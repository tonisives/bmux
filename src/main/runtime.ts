import { createFingerprintCatalog } from './fingerprint-catalog'
import type { FingerprintProfile, FingerprintLock } from '../shared/fingerprint'
import { fingerprintSettings, parseFingerprint, sameFingerprintProxy } from '../shared/fingerprint'
import { createAccountProxies } from './account-proxies'
import { createAccountMobility } from './account-mobility'
import { applyAccountMobility } from './account-mobility-runtime'
import { assertAccountSeals, assertAccountMutation, assertAccountCDP, sealAccount } from './account-seals'
import { createAgentStatePublisher } from './agent-state-publisher'
import { createSocialHooks } from './social-hooks'
import type { SocialHookConfig } from '../shared/social-hooks'
import { createBrowseRecorder } from './browse-recorder'
import { DEFAULT_SCROLLING, parseScrolling } from '../shared/scrolling'
import { navigateWindowHistory } from './window-navigation'
import { arrangePanes, maximizePane } from './pane-layout'
import { createAttentionRequests, requiresTaskVerification, warningEpisode } from './remote-attention'
import { createRemoteManagement } from './remote-management'
import { hostCredentialEncryption } from './host-credentials'
import { randomUUID } from 'node:crypto'
import type { PaneLayout } from './pane-layout'
import { buildInfo } from '../shared/build-info'
import { focusAgent } from './agent-focus'
import { createAgentRegistry } from './agent-registry'
import type { AgentInfo } from '../shared/agent-info'
import { AGENT_KEYS, DEFAULT_AGENTS, agentInfo, updateAgentInfo, validateAgentInfo, validateAgentRequirements } from '../shared/agent-info'
import type { RemoteView, RemoteViewAction, RemoteViewUpdate } from '../shared/remote'
import { removeProfile } from '../shared/profile-management'
import { renumberWindows } from '../shared/window-number'
import { connectionProfile, defaultConnectionId, paneConnectionId } from '../shared/profile-connections'
import { copyConnectionCookies } from './connection-cookies'
import { createFilePickers } from './file-pickers'
import { deviceSafeAreaInsets, deviceSafeAreaScript } from './device-safe-areas'
import { deviceScreenShape } from '../shared/device-frame'
import { app, BaseWindow, BrowserWindow, View, WebContentsView, session as electronSession, shell, dialog, Menu, webContents, safeStorage, screen, clipboard, net, nativeImage, systemPreferences } from 'electron'
import type { DownloadItem, WebContents } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Bounds, Client, Command, DialogPrompt, MessageDialogOptions, DevicePersona, Download, FindResult, InternalWindow, MediaDevice, Model, Pane, Permission, Profile, PublicState, Snapshot, WorkspaceSession } from '../shared/types'
import { cloneWindow, id, mapLayout, newPane, newSession, newWindow, paneById, paneInDirection, reassignConflictingPaneIds, removeSession, repairClientSelections, resolve, resolveWindow, selectClientWindow, splitLayout, tabById, updateAutomaticWindowName, walkPanes } from './model'
import { bookmarksPath, readModel, writeAtomic, writeModel } from './store'
import { importBrave, braveDirectory } from './brave'
import fsSync from 'node:fs'
import { switchClient } from './switch-client'
import { parseCommandLine } from '../shared/command-line'
import { resolvePaneTarget, selectedPane } from '../shared/command-target'
import { checkSessionTransfer, insertionIndex, moveWindow, reorderSession, rotatePanes, swapPanes, swapWindows, toggleWindowPin } from './movement'
import { createConfig, configPath, DEFAULT_MEMORY } from './config'
import type { Shortcut } from '../shared/keyboard'
import { readOnlyAction, DEFAULT_KEYBOARD, isModifierKeyBinding, matchesBinding, pageMotionsKeep, prefixAction, shortcutAction, shortcutWhen, shortcutMatchesContext } from '../shared/keyboard'
import { createPlugins } from './plugins'
import { createAccountJobs } from './account-jobs'
import { accountFingerprint, accountPaneIdentity, lockedPaneInventory } from './locked-pane-inventory'
import { createPluginBrowser } from './plugin-browser'
import { createWebsiteLocks } from './website-locks'
import { createVirtualMouse } from './virtual-mouse'
import { readsPage, withAgentReading } from './agent-reading'
import { agentAction, agentActionInput, createAgentActions } from './agent-actions'
import { agentScrollParams, smoothAgentScroll } from './agent-scroll'
import { keyboardScroll } from './keyboard-scroll'
import { createPluginOverlayDelivery, setPluginOverlayGeometry } from './plugin-overlay-delivery'
import { createAgentInputLock, createAgentInputOverrides, scheduleAgentInputUnlock } from './agent-input-lock'
import { DEFAULT_AGENT_FEEDBACK, parseAgentFeedback, resolveAgentFeedback } from '../shared/agent-feedback'
import { DEFAULT_REMOTE_PREVIEWS } from '../shared/remote-preview-settings'
import { remoteWebPreferences } from '../shared/remote-web-preferences'
import { agentCommandLabel } from './agent-command-feedback'
import { movePointer } from './pointer'
import { createActivity } from './activity'
import type { PluginContext } from '../shared/plugins'
import { createRequestFilters } from './request-filters'
import { createSavedForms } from './saved-forms'
import { createTextClipboard } from './text-clipboard'
import { createPageTools } from './page-tools'
import { waitOptions } from './wait'
import { DEFAULT_BROWSER, pageOrigin, siteSettings } from '../shared/browser-tools'
import type { BrowserToolsState } from '../shared/browser-tools'
import { sessionIsLocked, windowCloseBehavior } from '../shared/window-close'
import { backOpener } from '../shared/opener-navigation'
import { createExtensions } from './extensions'
import { installBitwardenExtension } from './bitwarden-extension'
import { createPasskeyChooser } from './passkey-choice'
import { createSecurityKeyPrompts } from './security-key'
import { bookmarkById, createBookmarkFolder, moveBookmark, removeBookmark, reorderBookmark, saveBookmark, updateBookmark } from './bookmarks'
import { bookmarkParametersAfterUrlChange, bookmarkParametersPath, readBookmarkParameters, writeBookmarkParameters } from './bookmark-parameters'
import { createBookmarkPluginPages } from './bookmark-plugin-pages'
import { readBookmarkPlugins, writeBookmarkPlugins } from './bookmark-plugin-store'
import { bookmarkPluginValues, matchesBookmarkPlugin } from '../shared/bookmark-plugins'
import type { BookmarkPluginAttachment } from '../shared/plugins'
import { editableBookmarkParameters, parameterizedBookmarkUrl } from '../shared/bookmark-parameters'
import { DEFAULT_SEARCH_APPS } from '../shared/search-app'
import type { SearchApp } from '../shared/search-app'
import { normalizeUrl } from './url'
import { createProfileProxyRelays, testProxyRelay, createProxyCredentialStore, parseProfileProxy, requiredHostProxy } from './profile-proxy'
import type { ProxyCredentials } from './profile-proxy'
import { createProxyRecovery } from './proxy-recovery'
import { createProxyNavigationRecovery } from './proxy-navigation-recovery'
import { createNavigationProxyHints } from './navigation-proxy-hints'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createControlLeases } from '../shared/remote'
import { createRemoteCapture } from './remote-capture'
import { assertFrameCapture, capturePageFrame, frameCaptureError } from './frame-capture'
import { collapsedOverlayWidth, fitPluginOverlay, pluginOverlayHeight } from '../shared/plugin-overlay'
import type { PaneOverlayAgent, PluginOverlayBounds, PluginOverlayContent } from '../shared/plugin-overlay'
import { captureViewportScreenshot } from './viewport-screenshot'
import { deviceUserAgent, deviceUserAgentMetadata, deviceViewport, fittedDeviceBounds, parseDevicePersona, deviceLabel } from './device-persona'
import { dockAtEdge, dockPane, forgetPlacement, layoutPaneIds, liftPane, raisePane, rememberPlacement } from './floating'
import { clampFloat, FLOAT_CONTENT_INSET, FLOAT_CONTENT_VERTICAL_INSET, FLOAT_HEADER, FLOAT_PAGE_RADIUS, FLOAT_RADIUS, OVERLAY_RADIUS, POPUP_RADIUS, SPLIT_PAGE_RADIUS, splitEdges } from '../shared/floating'
import { contextLinkExpression, resolvedContextLink } from './context-link'
import { createClickMode } from './click-mode'
import { createDoubleTapTracker, DEFAULT_CLICK_MODE } from '../shared/click-mode'
import { createSerialNavigationQueue, startNavigationCrashRecovery } from './crash-recovery'
import { trackSiteSecurity } from './site-security'
import type { SiteSecurity } from '../shared/site-security'
import { initialSecurity } from '../shared/site-security'
import { createMemoryDiagnostics, memoryOwners, memorySample, MEMORY_INTERVAL_MS } from './memory'
import { shouldDeferStartupPane } from './startup-restore'
import { createAutomationPolicy } from './automation-policy'
import { automationProfileLimits, automationWebsiteHost, updateAutomationSafetyLimit, updateAutomationSiteExclusion, automationTargetUrl, DEFAULT_AUTOMATION, matchingAutomationGroup, paceAutomationCommand } from '../shared/automation'
import { automationWarningScript, createAutomationSafety } from './automation-safety'
import type { AutomationWarning } from '../shared/automation'
import { recordHistory } from '../shared/history'
import { localMediaResponse } from './local-media'
import { loadPage, settlePageNavigation, goToPageHistory } from './navigation'
import { createFaviconCache } from './favicon-cache'
import { createPreviewCache } from './preview-cache'
import { createPreviewRefresh } from './preview-refresh'
import { createSwipeNavigation } from './swipe-navigation'
import { createUnloadGuard } from './unload-guard'
import { recentBackgroundPanes } from './recent-panes'
import { clipViewportInput, clearViewportInput } from './viewport-input'
import { createViewportPan, viewportPanEvaluator } from './viewport-pan'
import { viewportZoomFactor, viewportPanMetrics, scaledViewportSize } from '../shared/viewport-pan'
import { lockMenuIcon } from './lock-menu-icons'
import { latestLocalSession, projectRemoteWorkspace, remoteWorkspaceId, remoteWorkspaceMutation, remoteWorkspaceShortcut, remoteWorkspaceTargets } from '../shared/remote-workspace'

type LiveTab = { inputLock?: ReturnType<typeof createAgentInputLock>; pagePan?: ReturnType<typeof createViewportPan>; shieldPan?: ReturnType<typeof createViewportPan>; view: WebContentsView; remoteFrame?: View; camera?: WebContentsView; contents: Electron.WebContents; parent: BaseWindow; disposed: boolean; ready: Promise<void>; initialNavigation?: Promise<void>; initialHistory?: { index: number; blankIndex: number; started: boolean; cancelled: boolean }; deviceScale?: number; viewportEmulation?: string; pendingNavigation?: symbol; pendingUrl?: string; closing?: Promise<boolean>; cancelClose?: () => void; cancelNavigation?: () => void; refreshSwipe?: ReturnType<typeof createSwipeNavigation>; unloadGuard?: ReturnType<typeof createUnloadGuard>; muted?: boolean }
type LiveClient = { pluginOverlays: Map<string, WebContentsView>; window: BaseWindow; chrome: WebContentsView; floats: Map<string, WebContentsView>; floatingBounds: Map<string, Bounds>; linkPreview: WebContentsView; tabTooltip: WebContentsView; linkUrl: string; linkTabId?: string; dismissedPermissions: Set<string>; bounds: Bounds[]; pageFocused: boolean; pendingPageFocus?: string }
export type RemotePage = { key: string; title: string; url?: string; workspace?: boolean; previews?: () => Promise<Record<string, Snapshot>>; view?: RemoteView; attach?: (contents: WebContents, close: () => Promise<unknown>, update: (state: RemoteViewUpdate) => void, pane?: string) => void }
// Debugger detach can settle pending work inside Chromium's WebContents destructor,
// before isDestroyed() changes. A requested close must block new navigation too.
let isLiveTabOpen = (live: LiveTab) => !live.disposed && !live.closing && !live.contents.isDestroyed()
let pageRoot = (live: LiveTab) => live.remoteFrame ?? live.view
let removeRemoteFrame = (live: LiveTab) => {
  if (!live.remoteFrame) return
  let focused = live.contents.isFocused()
  clearViewportInput(live.contents)
  live.remoteFrame.removeChildView(live.view)
  if (!live.parent.isDestroyed()) {
    live.parent.contentView.removeChildView(live.remoteFrame)
    live.parent.contentView.addChildView(live.view)
  }
  live.remoteFrame = undefined
  if (focused && live.parent.isFocused()) live.contents.focus()
}
type PendingPermission = Permission & { replies: ((allowed: boolean) => void)[]; privateSessionId?: string }
type MediaInteraction = { paneId: string; origin: string; expires: number; requested: boolean }
let sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
let focusWindow = async (window: BaseWindow) => {
  for (let attempt = 0; attempt < 3; attempt++) {
    window.focus()
    await sleep(attempt ? 80 : 200)
    if (window.isFocused()) return
  }
}
let errorText = (error: unknown) => error instanceof Error ? error.message : String(error)
let navigationAborted = (error: unknown) => {
  if (!error || typeof error !== 'object') return false
  return ('code' in error && error.code === 'ERR_ABORTED') || ('errno' in error && error.errno === -3)
}
let required = (args: Record<string, unknown>, name: string) => {
  let value = args[name]
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} is required`)
  return value.trim()
}
export let createRuntime = (dataDirectory: string, settingsChanged = () => {}, account?: (endpoint: string, body?: unknown) => Promise<unknown>) => {
  let bookmarkFile = bookmarksPath(configPath(dataDirectory))
  let parameterFile = bookmarkParametersPath(configPath(dataDirectory))
  let model: Model = readModel(dataDirectory, bookmarkFile)
  assertAccountSeals(model)
  let accountNetworkBlocks = new Set<Electron.Session>()
  for (let connection of Object.keys(model.accountRetired ?? {})) {
    let browser = electronSession.fromPartition('persist:' + connection)
    accountNetworkBlocks.add(browser)
    browser.webRequest.onBeforeRequest((_request, callback) => callback({ cancel: true }))
  }
  let interactiveOnly = process.env.BMUX_INTERACTIVE_ONLY === 'true'
  let idleAutomationProfile = process.env.BMUX_UNLOAD_IDLE_AUTOMATION_PROFILE?.trim()
  if (interactiveOnly && (model.sessions.length !== 1 || model.sessions[0].windows.length !== 1 || model.sessions[0].windows[0].panes.length !== 1)) throw new Error('Included browser requires one session and one pane')
  let hostProxy = requiredHostProxy(process.env.BMUX_REQUIRED_PROXY)
  let sharedProxyRoute = process.env.BMUX_SHARED_ACCOUNT_PROXY_ROUTE || undefined
  let idleAccountHost = process.env.BMUX_UNLOAD_IDLE_ACCOUNT_PAGES === '1'
  let unloadIdleAccountPages = !!sharedProxyRoute || idleAccountHost
  if (sharedProxyRoute && (sharedProxyRoute !== 'us-west' || hostProxy?.host !== 'nord-us.scraper.svc.cluster.local' || hostProxy.protocol !== 'http' || hostProxy.port !== 8888)) throw new Error('Shared account host requires the US West gateway')
  let controls = createControlLeases()
  let attention = createAttentionRequests(path.join(dataDirectory,'remote-attention.json'))
  let viewportPanModes = new Set<string>()
  let setViewportPanMode = (pane: string, enabled: boolean) => {
    if (enabled) viewportPanModes.add(pane)
    else viewportPanModes.delete(pane)
    void tabs.get(pane)?.pagePan?.refresh()
    void tabs.get(pane)?.shieldPan?.refresh()
    publish()
  }
  let zoomViewport = (pane: string, delta: number) => {
    let live = tabs.get(pane)
    if (!live || !Number.isFinite(delta) || automatedContents.has(live.contents.id)) return
    let tab = tabById(model, pane).tab
    tab.zoom = viewportZoomFactor(tab.zoom || 1, delta)
    live.contents.setZoomFactor(lockedViewport(pane) ? 1 : tab.zoom)
    save(); void scheduleVisuals()
  }
  let viewportSequence = 0
  let remoteViewports = new Map<string, { width: number; height: number; generation: number }>()
  let remoteSizes = new Map<string, { width: number; height: number; lease: number; previous: Electron.Rectangle }>()
  let lockedViewport = (paneId: string) => walkPanes(model).find(item => item.pane.id === paneId)?.window.lockedViewports?.[paneId]
  let fixedViewport = (paneId: string) => {
    let { session, window } = paneById(model, paneId), remote = remoteSizes.get(paneId)
    return window.lockedViewports?.[paneId] ?? (remote && controls.get(session.id)?.generation === remote.lease ? remote : undefined)
  }
  let remoteViewport = (pane: string) => {
    let bounds = tabs.get(pane)?.view.getBounds()
    if (!bounds) return undefined
    let current = remoteViewports.get(pane)
    if (!current || current.width !== bounds.width || current.height !== bounds.height) { current = { width: bounds.width, height: bounds.height, generation: ++viewportSequence }; remoteViewports.set(pane, current) }
    return current
  }
  let remoteNavigationListeners = new Set<(loadingPane?: string) => void>()
  let remotePageNavigated = (loadingPane?: string) => { for (let listener of remoteNavigationListeners) listener(loadingPane) }
  let clearRemoteSizes = () => {
    let changed = false
    for (let [pane, size] of remoteSizes) {
      let session = walkPanes(model).find(item => item.pane.id === pane)?.session
      if (session && controls.get(session.id)?.generation === size.lease) continue
      let live = tabs.get(pane)
      if (live && !live.disposed && !lockedViewport(pane)) { removeRemoteFrame(live); live.view.setBounds(size.previous) }
      remoteSizes.delete(pane)
      changed = true
    }
    if (changed) void scheduleVisuals()
  }
  let accountBlocked = (connection: string) => !!model.accountRetired?.[connection] || !!model.accountStaged?.[connection]
  let managedConnection = (pane: Model['sessions'][number]['windows'][number]['panes'][number]) => Object.values(model.accountSeals ?? {}).some(seal => seal.identity.connectionId === paneConnectionId(pane))
  let managedSession = (sessionId: string) => model.sessions.some(session => session.id === sessionId && session.windows.some(window => window.panes.some(managedConnection)))
  let reclaimDesktopControl = (sessionId: string) => {
    if (managedSession(sessionId)) return
    controls.release(sessionId)
    clearRemoteSizes()
    void scheduleVisuals()
    publish()
  }
  let pluginActor = new AsyncLocalStorage<boolean>()
  let pluginCommand = new AsyncLocalStorage<PluginContext & { signal?: AbortSignal }>(), websiteLocks = createWebsiteLocks()
  let remoteActor = new AsyncLocalStorage<{ owner: string; generation: number }>()
  let scheduledActors = new Map<string, { actor: { owner: string; generation: number }; pane: string; guard: () => void }>()
  let accountJobScope = <T>(context: PluginContext, method: string, operation: () => Promise<T>) => {
    let job = context.runId ? scheduledActors.get(context.runId) : undefined
    if (!job) return operation()
    if (context.paneId !== job.pane) throw new Error('ACCOUNT_JOB_PANE_CHANGED')
    if (!['dom','eval','wait','fill','type','click','cdp','navigate','back','forward','reload','key','scroll','screenshot','forms.list','forms.fill','script.install'].includes(method)) throw new Error('ACCOUNT_JOB_COMMAND_BLOCKED')
    job.guard()
    return remoteActor.run(job.actor, operation)
  }
  let humanInput = new AsyncLocalStorage<boolean>()
  // Account jobs borrow a remote lease but run unattended, so site policy still applies to them.
  let remotePerson = (owner?: string) => !!owner && !owner.startsWith('account-job:')
  let isAutomationCommand = (sourceClientId?: string) => !sourceClientId && !remoteActor.getStore() && !humanInput.getStore()
  let controlObservation = new Set(['state', 'status', 'list-sessions', 'list-clients', 'list-windows', 'list-panes', 'profile.list', 'browser.status', 'automation.status', 'dom', 'screenshot', 'remote.attention-wait', 'client.tooltip'])
  let checkControl = (method: string, args: Record<string, unknown>, sourceClientId?: string) => {
    if (controlObservation.has(method) || method === 'permission.media.prepare') return
    let actor = remoteActor.getStore()
    let paneId = args.tab ?? args.pane
    if (method === 'agent.focus' && typeof paneId === 'string' && !currentPane(paneId)) return
    let clientId = typeof args.client === 'string' ? args.client : sourceClientId
    let clientSession = ['client.overlay', 'focus-ui', 'focus-page', 'click-mode'].includes(method) ? model.clients.find(client => client.id === clientId)?.sessionId : undefined
    let affectedProfile = typeof args.profile === 'string' ? args.profile : undefined
    if (method === 'browser.set' && args.scope === 'global') paneId = undefined
    if (method === 'browser.set' && args.scope === 'profile' && typeof paneId === 'string') { affectedProfile = paneById(model, paneId).pane.profileId; paneId = undefined }
    if (method === 'permission.respond') { affectedProfile = permissions.get(String(args.id))?.profileId; paneId = undefined }
    let sessions = typeof paneId === 'string' ? [paneById(model, paneId).session]
      : typeof args.session === 'string' ? model.sessions.filter(session => session.id === args.session)
        : typeof args.window === 'string' ? model.sessions.filter(session => session.windows.some(window => window.id === args.window))
          : clientSession ? model.sessions.filter(session => session.id === clientSession)
            : affectedProfile ? model.sessions.filter(session => session.windows.some(window => window.panes.some(pane => pane.profileId === affectedProfile)))
              : model.sessions
    if (['navigate', 'back', 'forward', 'reload', 'hard-reload', 'stop', 'eval', 'cdp', 'click', 'type', 'key', 'scroll', 'forms.fill', 'plugin.run'].includes(method)) {
      let panes = sessions.flatMap(session => session.windows.flatMap(window => window.panes)).filter(pane => typeof paneId !== 'string' || pane.id === paneId)
      if (panes.some(managedConnection) && !actor) throw new Error('ACCOUNT_CONTROL_REQUIRED')
    }
    for (let session of sessions) {
      if ((typeof paneId === 'string' || args.session || args.window || affectedProfile) && session.windows.some(window => window.panes.some(pane => (typeof paneId !== 'string' || pane.id === paneId) && accountBlocked(paneConnectionId(pane))))) throw new Error('ACCOUNT_HOST_INACTIVE')
      controls.assert(session.id, actor?.owner, actor?.generation)
    }
  }
  let crashRecovery = startNavigationCrashRecovery(dataDirectory, model)
  let startupNotice = crashRecovery.startupNotice
  let credentialEncryption = process.env.BMUX_HOST_CREDENTIAL_KEY_FILE ? hostCredentialEncryption(process.env.BMUX_HOST_CREDENTIAL_KEY_FILE) : { available:() => safeStorage.isEncryptionAvailable(), encrypt:(text: string) => safeStorage.encryptString(text), decrypt:(data: Buffer) => safeStorage.decryptString(data) }
  let proxyCredentials = createProxyCredentialStore({ directory: path.join(dataDirectory, 'proxy-credentials'), ...credentialEncryption })
  let accountProxies = createAccountProxies()
  let proxyRelays = createProfileProxyRelays(proxyCredentials, accountProxies.resolve)
  let profileNetworkReady = new Map<string, Promise<void>>()
  let blockedProfileNetworks = new Map<string, { wait: Promise<void>; continue: () => void }>()
  let appliedProfileProxies = new Set<string>()
  let proxyLogin = (event: Electron.Event, _contents: WebContents | null, _details: Electron.AuthenticationResponseDetails, auth: Electron.AuthInfo, callback: (username?: string, password?: string) => void) => {
    if (!auth.isProxy) return
    let relay = proxyRelays.authentication(auth.host, auth.port)
    if (!relay) return
    event.preventDefault()
    callback(relay.username, relay.password)
  }
  app.on('login', proxyLogin)
  if (startupNotice) writeModel(dataDirectory, model, bookmarkFile)
  let navigationCrashMarker = crashRecovery.marker
  let queueRestoredNavigation = createSerialNavigationQueue()
  let recoveryTabs = new Set(crashRecovery.serializeRestores ? walkPanes(model).map(({ pane }) => pane.id) : [])
  let closedTabs: ({ kind: 'window'; sessionId: string; index: number; window: InternalWindow } | { kind: 'pane'; windowId: string; index: number; pane: Pane; layout: InternalWindow['layout']; floating: InternalWindow['floating']; remainingPaneIds: string[] })[] = []
  let bookmarkParameters = readBookmarkParameters(parameterFile)
  let bookmarkPluginFile = path.join(path.dirname(parameterFile), 'bookmark-plugins.yaml')
  let bookmarkPlugins = readBookmarkPlugins(bookmarkPluginFile)
  let clients = new Map<string, LiveClient>()
  let browseRecorder = createBrowseRecorder()
  let tabs = new Map<string, LiveTab>()
  let deferredTabs = new Set<string>()
  let deferredLinkLoads = new Map<string, Electron.LoadURLOptions>()
  let motionPanes = new Set<string>()
  let idleUnloaded = new Set<string>()
  let idleHistory = new Map<string, { entries: Electron.NavigationEntry[]; index: number }>()
  let idleClosing = new Set<string>()
  let idleRelease = new Map<string, Promise<void>>()
  let scriptTouchedTabs = new Set<string>()
  let lastTabUse = new Map<string, number>()
  let lastPaneVisit = new Map<string, number>()
  let previouslyVisibleTabs = new Set<string>()
  let idleCheckRunning = false
  let pageLimitTimer: ReturnType<typeof setTimeout> | undefined
  let hosts = new Map<string, BaseWindow>()
  let filePickers = createFilePickers(() => { void scheduleVisuals() })
  let memoryTimer: ReturnType<typeof setInterval> | undefined
  let idleUnloadTimer: ReturnType<typeof setInterval> | undefined
  let previewTimer: ReturnType<typeof setInterval> | undefined
  let memory = createMemoryDiagnostics(previous => {
    let owners = memoryOwners(webContents.getAllWebContents())
    let tabDetails = walkPanes(model).map(({ session, window, pane }) => {
      let candidate = tabs.get(pane.id)
      let live = candidate && !candidate.disposed && !candidate.contents.isDestroyed() ? candidate : undefined
      return {
        paneId: pane.id, windowId: window.id, sessionId: session.id, profileId: pane.profileId,
        webContentsId: live ? live.contents.id : null,
        visible: Boolean(live && !live.parent.isDestroyed() && live.parent.isVisible() && !live.parent.isMinimized() && live.view.getVisible()),
        backgroundThrottling: live ? live.contents.getBackgroundThrottling() : null,
        busy: tabQueues.has(pane.id),
      }
    })
    return memorySample(app.getAppMetrics(), owners, tabDetails, previous)
  })
  let configuredProfiles = new Set<string>()
  let defaultUserAgents = new Map<string, string>()
  let lastCacheChecks = new Map<string, number>()
  let profileCaches: PublicState['profileCaches'] = {}
  let profileProxyTests: PublicState['profileProxyTests'] = {}
  let profileProxyFailures: PublicState['profileProxyFailures'] = {}
  let extensionWindows = new Set<BrowserWindow>()
  let openExtensionWindow = async (profileId: string, details: { url?: string | string[]; width?: number; height?: number; focused?: boolean }): Promise<BrowserWindow> => {
    let url = Array.isArray(details.url) ? details.url[0] : details.url
    if (!url) throw new Error('Extension window URL is required')
    let parsed = new URL(url)
    let privateOwner = model.sessions.find(item => item.private && profileId.startsWith(`private:${item.id}:`))
    let session = privateOwner ? browserSession(profileId.slice(`private:${privateOwner.id}:`.length), privateOwner.id) : browserSession(profileId)
    if (parsed.protocol !== 'chrome-extension:' || !session.extensions.getExtension(parsed.hostname)) throw new Error('Only installed extension pages can open extension windows')
    let window = new BrowserWindow({ show: false, width: Math.max(320, Math.min(1200, details.width ?? 420)), height: Math.max(240, Math.min(1000, details.height ?? 640)), webPreferences: { session, sandbox: true, contextIsolation: true, nodeIntegration: false } })
    extensionWindows.add(window)
    window.on('closed', () => extensionWindows.delete(window))
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', (event, target) => { let next = new URL(target); if (next.protocol !== parsed.protocol || next.hostname !== parsed.hostname) event.preventDefault() })
    extensions.track(profileId, window.webContents, window, true)
    try { await window.loadURL(url) } catch (error) { window.destroy(); throw error }
    if (details.focused !== false) { window.show(); window.focus() } else window.showInactive()
    return window
  }
  let extensions = createExtensions(dataDirectory, profileId => ({
    createTab: async details => {
      let client = model.clients.find(client => client.id === focusedClientId)
      let pane = client?.paneId ? paneById(model, client.paneId).pane : undefined
      let owner = pane && paneById(model, pane.id).session
      let selected = !!pane && (owner?.private ? `private:${owner.id}:${paneConnectionId(pane)}` : paneConnectionId(pane)) === profileId
      // Panes only hold websites. An extension in another profile must not take focus.
      if (details.url?.startsWith('chrome-extension:')) {
        let window = await openExtensionWindow(profileId, { url: details.url, width: 1000, height: 760, focused: details.active !== false && selected && !!BaseWindow.getFocusedWindow() })
        return [window.webContents, window]
      }
      if (!pane || !selected) throw new Error('Select a pane in the extension profile first')
      let tab = await execute({ method: 'tab.create', args: { pane: pane.id, url: details.url ?? 'about:blank', ...(details.active !== false ? { client: client!.id } : {}) } }) as { id: string }
      let live = tabs.get(tab.id)!
      return [live.contents, live.parent]
    },
    selectTab: contents => {
      let target = [...tabs].find(([, live]) => live.contents === contents)
      let client = model.clients.find(client => client.id === focusedClientId)
      if (target && client) { let { window } = paneById(model, target[0]); if (client.windowId !== window.id) void execute({ method: 'select-window', args: { client: client.id, window: window.id } }).catch(() => undefined) }
    },
    removeTab: contents => {
      let target = [...tabs].find(([, live]) => live.contents === contents)
      if (target && !contents.isDestroyed()) void execute({ method: 'tab.close', args: { tab: target[0] } }).catch(() => undefined)
      if (!target) { let window = [...extensionWindows].find(window => !window.isDestroyed() && window.webContents === contents); window?.close() }
    },
    createWindow: details => openExtensionWindow(profileId, details),
    removeWindow: window => { if (extensionWindows.has(window as BrowserWindow)) window.close() },
    requestPermissions: async () => false,
    choosePasskey: (contents, request) => choosePasskey(contents, request),
  }), () => publish())
  let security: Record<string, SiteSecurity> = {}
  let previewCache = createPreviewCache(dataDirectory)
  let snapshots = previewCache.snapshots
  let previewOwners = () => walkPanes(model).map(({ session, window, pane }) => ({ paneId: pane.id, windowId: window.id, profileId: pane.profileId, persistent: !session.private && !session.ephemeral }))
  let crashes: Record<string, string> = {}
  let failedUrls: Record<string, string> = {}
  let navigationProxyHints = createNavigationProxyHints(() => publish())
  let setNavigationError = (tabId: string, error: string, url?: string) => {
    crashes[tabId] = error
    let pane = walkPanes(model).find(item => item.pane.id === tabId)?.pane
    let connection = pane && paneConnectionId(pane), proxied = !!connection && !!(hostProxy ?? connectionProfile(model, connection).proxy)
    failedUrls[tabId] = url ?? pane?.url ?? ''
    navigationProxyHints.record(tabId, error, failedUrls[tabId], proxied, !!hostProxy)
    if (pane && connection) proxyNavigationRecovery.record(tabId, connection, url ?? pane.url, error, proxied)
  }
  let clearNavigationError = (tabId: string) => { delete crashes[tabId]; delete failedUrls[tabId]; navigationProxyHints.clear(tabId); proxyNavigationRecovery.clear(tabId) }
  let loading: Record<string, boolean> = {}
  let audio: PublicState['audio'] = {}
  let favicons: Record<string, string> = {}
  let faviconCache = createFaviconCache(dataDirectory)
  let faviconRevisions = new Map<string, number>()
  let findResults: Record<string, FindResult & { clientId?: string }> = {}
  // The page whose Vim motions opened Find, and its latest text.
  let vimFind: { tabId: string; key: string; turn: number } | undefined
  let permissions = new Map<string, PendingPermission>()
  let permissionGrants = new Map<string, boolean>()
  let mediaTabs = new Set<string>()
  let mediaInteractions = new WeakMap<WebContents, MediaInteraction>()
  let permissionScope = (profileId: string, privateSessionId?: string) => privateSessionId ? `private:${privateSessionId}:${profileId}` : profileId
  let mediaGrant = (key: string, device: MediaDevice) => permissionGrants.get(`${key}:${device}`) ?? permissionGrants.get(key)
  let soundKey = (tabId: string, url: string) => {
    let { pane, session } = tabById(model, tabId)
    return `${permissionScope(pane.profileId, session.private ? session.id : undefined)}|${pageOrigin(url)}|sound`
  }
  let soundAllowed = (tabId: string, url: string) => permissionGrants.get(soundKey(tabId, url)) ?? (configuration?.sound !== 'ask' || url.startsWith('file:'))
  // A site muted by default still shows the speaker, which allows it. A blocked site does not.
  let soundBlocked = (tabId: string, url: string) => !soundAllowed(tabId, url) && (permissionGrants.has(soundKey(tabId, url)) || !pageOrigin(url))
  let setSoundPermission = (tabId: string, url: string, allow?: boolean) => {
    if (allow === undefined) permissionGrants.delete(soundKey(tabId, url))
    else permissionGrants.set(soundKey(tabId, url), allow)
    if (!tabById(model, tabId).session.private) savePermissionGrants()
  }
  let applySound = (tabId: string, live: LiveTab, url = live.contents.getURL()) => {
    if (live.disposed || live.contents.isDestroyed()) return
    let remotePage = remotePages.has(tabId)
    let muted = !remotePage && !soundAllowed(tabId, url) || !!live.muted
    live.contents.setAudioMuted(muted)
    audio[tabId] = { playing: (remotePage || !soundBlocked(tabId, url)) && live.contents.isCurrentlyAudible(), muted }
  }
  let mediaAuthorization = Promise.resolve()
  let mediaKind = (device: MediaDevice) => device === 'audio' ? 'microphone' : 'camera'
  let mediaAccessStatus = (device: MediaDevice) => process.platform === 'darwin' && !app.commandLine.hasSwitch('use-fake-device-for-media-stream')
    ? systemPreferences.getMediaAccessStatus(mediaKind(device)) : 'granted'
  let authorizeMedia = (devices: MediaDevice[]) => {
    let request = mediaAuthorization.then(async () => {
      let blocked: MediaDevice[] = []
      for (let device of devices) {
        let status = mediaAccessStatus(device)
        if (status !== 'granted' && !(status === 'not-determined' && await systemPreferences.askForMediaAccess(mediaKind(device)))) blocked.push(device)
      }
      return blocked
    })
    mediaAuthorization = request.then(() => undefined, () => undefined)
    return request
  }
  let mediaAllowed = (key: string, device: MediaDevice) => mediaGrant(key, device) === true && mediaAccessStatus(device) === 'granted'
  let paneHasMediaInput = (paneId: string, contents: WebContents) => {
    let live = tabs.get(paneId), client = model.clients.find(client => client.id === focusedClientId)
    let owner = client && clients.get(client.id)
    return !!live && live.contents === contents && !live.disposed && !contents.isDestroyed() &&
      client?.paneId === paneId && owner?.window === live.parent && live.parent.isFocused() &&
      live.view.getVisible() && !overlays.has(client.id) && !automatedContents.has(contents.id)
  }
  let recentMediaInteraction = (contents: WebContents, origin: string) => {
    let interaction = mediaInteractions.get(contents)
    return interaction?.origin === origin && interaction.expires > Date.now() && paneHasMediaInput(interaction.paneId, contents) && pageOrigin(contents.getURL()) === origin ? interaction : undefined
  }
  let pendingMediaPermission = (paneId: string, origin: string) => [...permissions.values()].find(request => request.paneId === paneId && request.origin === origin && request.mediaDevices)
  let queueMediaPermission = (target: Pick<PendingPermission, 'paneId' | 'origin' | 'profileId' | 'privateSessionId'>, devices: MediaDevice[], reply?: (allowed: boolean) => void, reopen = false) => {
    let request = pendingMediaPermission(target.paneId, target.origin)
    if (!request) {
      request = { ...target, id: id('permission'), permission: 'media', replies: [], mediaDevices: devices }
      permissions.set(request.id, request)
    } else {
      let additions = devices.filter(device => !request!.mediaDevices?.includes(device))
      if (additions.length) request.mediaDevices = [...request.mediaDevices!, ...additions]
    }
    if (reply) request.replies.push(reply)
    if (reopen && focusedClientId) clients.get(focusedClientId)?.dismissedPermissions.delete(request.id)
    publish()
  }
  let answerPermission = (request: PendingPermission, allowed: boolean) => {
    permissions.delete(request.id)
    for (let reply of request.replies) reply(allowed)
  }
  let promptMediaControl = (paneId: string, contents: WebContents, origin: string, devices: MediaDevice[]) => {
    let interaction = recentMediaInteraction(contents, origin)
    if (!interaction || interaction.paneId !== paneId || interaction.requested) return
    // Give a real capture request priority. Some site controls stop at a
    // cached denial without requesting a stream.
    setTimeout(() => {
      if (interaction.requested || recentMediaInteraction(contents, origin) !== interaction) return
      mediaInteractions.delete(contents)
      let { pane, session } = paneById(model, paneId)
      let privateSessionId = session.private ? session.id : undefined
      let key = `${permissionScope(pane.profileId, privateSessionId)}|${origin}|media`
      let missing = [...new Set(devices)].filter(device => !mediaAllowed(key, device))
      if (missing.length) queueMediaPermission({ paneId, origin, profileId: pane.profileId, privateSessionId }, missing, undefined, true)
    }, 100).unref()
  }
  let resetTabMedia = (paneId: string) => {
    mediaTabs.delete(paneId)
    for (let request of permissions.values()) if (request.paneId === paneId && request.mediaDevices) answerPermission(request, false)
  }
  let downloads: Download[] = []
  let downloadItems = new Map<string, DownloadItem>()
  let downloadPaths = new Set<string>()
  let focusedClientId: string | null = null
  let preferredClient = () => model.clients.find(client => client.id === (focusedClientId ?? model.lastFocusedClientId)) ?? model.clients[0]
  let pointerTarget: { clientId: string; paneId: string; expires: number; origin: { x: number; y: number } } | undefined
  let permissionFocusTarget: { clientId: string; paneId: string } | undefined
  let requestPaneFocus = (clientId: string, paneId: string) => {
    let owner = clients.get(clientId)
    if (owner) owner.pendingPageFocus = paneId
  }
  let dialogPrompts = new Map<string, { prompt: DialogPrompt; respond: (response: number) => void; cancel: () => void }>()
  let overlays = new Set<string>()
  let pageOverlays = new Set<string>()
  let raisedOverlayChrome = new Set<string>()
  let keepsPages = (clientId: string) => dialogPrompts.has(clientId) || pageOverlays.has(clientId)
  let automatedContents = new Set<number>()
  let visualQueue: Promise<void> = Promise.resolve()
  let tabQueues = new Map<string, Promise<unknown>>()
  let persistTimer: ReturnType<typeof setTimeout> | undefined
  let publishTimer: ReturnType<typeof setTimeout> | undefined, overlayPublishTimer: ReturnType<typeof setTimeout> | undefined
  let shuttingDown = false
  let prefixUntil = 0
  let pendingSequence: { key: string; clientId: string; contentsId: number; expires: number } | undefined
  let pendingFollowUp: { clientId: string; bindings: Record<string, string>; expires: number } | undefined
  let pendingModifierShortcut: { binding: Shortcut; clientId: string; code: string; contentsId: number } | undefined
  let legacyPrefix: string | undefined
  let configuration: ReturnType<typeof createConfig> | undefined
  let searchAppForSession = (session: { private?: boolean }) => (configuration?.searchApps ?? DEFAULT_SEARCH_APPS)[session.private ? 'private' : 'normal']
  let filters: ReturnType<typeof createRequestFilters> | undefined
  let savedForms: ReturnType<typeof createSavedForms> | undefined
  let textClipboard = createTextClipboard(clipboard)
  let bookmarkPluginPages: ReturnType<typeof createBookmarkPluginPages> | undefined
  let pageTools: ReturnType<typeof createPageTools> | undefined
  let doubleTap = createDoubleTapTracker()
  let publishClickMode = () => {}
  // Vim motions go on in a pane opened from a link on their page.
  let keepMotions = (from: string, opened: string) => { if (pageTools?.motions(from)) motionPanes.add(opened) }
  let clickMode = createClickMode({
    frames: (tabId, expression) => pageTools?.frameContexts(tabId, expression) ?? Promise.resolve([]),
    valid: (clientId, tabId, contents) => {
      let client = model.clients.find(client => client.id === clientId), owner = clients.get(clientId)
      if (!client || !owner || client.id !== focusedClientId || !owner.window.isFocused() || overlays.has(clientId) || !client.paneId) return false
      let pane = paneById(model, client.paneId).pane
      return pane.id === tabId && tabs.get(tabId)?.contents === contents && tabs.get(tabId)?.parent === owner.window
    },
    openLink: async (clientId, tabId, url, action) => {
      let pane = tabById(model, tabId).pane
      if (action === 'float') await execute({ method: 'new-pane', args: { pane: pane.id, client: clientId, url, link: true } }, clientId)
      else await execute({ method: 'split-window', args: { pane: pane.id, client: clientId, url, link: true, axis: 'horizontal', before: action === 'split-left' } }, clientId)
    },
    error: error => reportError(error),
    changed: () => publishClickMode(),
  })
  let browserSettings = () => configuration?.browser ?? DEFAULT_BROWSER
  let toolsState = (): BrowserToolsState | undefined => filters ? {
    defaults: { adblock: browserSettings().adblock, darkMode: browserSettings().darkMode },
    filters: filters.status(), scripts: pageTools?.list() ?? [],
    tabs: Object.fromEntries([...tabs].map(([tabId, live]) => {
      let url = live.contents.isDestroyed() ? '' : live.contents.getURL()
      let { pane, session } = tabById(model, tabId)
      let origin = pageOrigin(url)
      let key = `${permissionScope(pane.profileId, session.private ? session.id : undefined)}|${origin}|media`
      let mediaPermissions = origin ? { audio: mediaGrant(key, 'audio'), video: mediaGrant(key, 'video') } : undefined
      let sound = origin ? { allowed: soundAllowed(tabId, url), saved: permissionGrants.has(soundKey(tabId, url)) } : undefined
      return [tabId, { origin, mediaPermissions, sound, error: pageTools?.error(tabId), profileDefaults: siteSettings(browserSettings(), pane.profileId, ''), siteDefaults: siteSettings(browserSettings(), pane.profileId, url), ...siteSettings(browserSettings(), pane.profileId, url), ...(pane.adblock === undefined ? {} : { adblock: pane.adblock }), ...filters!.counts(tabId) }]
    })),
  } : undefined
  let socialHooks: ReturnType<typeof createSocialHooks> | undefined
  let socialHookTimer: ReturnType<typeof setInterval> | undefined
  let plugins: ReturnType<typeof createPlugins> | undefined
  let automation: ReturnType<typeof createAutomationPolicy> | undefined
  let agentStatePublisher = createAgentStatePublisher(() => publish())
  let activeAgents = new Map<string, { paneId: string; lastUsed: number; pending: number } & ReturnType<typeof agentInfo>>()
  // Numeric pane IDs are reused; pending work belongs to the original pane object.
  let agentTarget = new AsyncLocalStorage<Pane>()
  let currentPane = (paneId: string) => walkPanes(model).find(({ pane }) => pane.id === paneId)?.pane
  let assertAgentTarget = (paneId: string) => {
    let target = agentTarget.getStore()
    if (target?.id === paneId && currentPane(paneId) !== target) throw new Error(`Pane '${paneId}' was closed or replaced`)
  }
  let activity = createActivity(path.join(dataDirectory, 'agent-activity.json'))
  let activityTimer = setInterval(() => activity.tick(), 1000); activityTimer.unref()
  let trackActivity = (paneId: string, agentId: string, method: string, actor?: AgentInfo) => { let { pane, session } = paneById(model, paneId); return activity.begin({ ...agentInfo(actor ?? pane), paneId, sessionId: session.id, profileId: pane.profileId, agentId }, method) }
  let agentRegistry = createAgentRegistry(model.sessions.flatMap(session => session.windows.flatMap(window => window.panes)))
  let agentFeedback = () => configuration?.agentFeedback ?? DEFAULT_AGENT_FEEDBACK
  let virtualMouse = createVirtualMouse(undefined, undefined, paneId => resolveAgentFeedback(agentFeedback(), currentPane(paneId)?.profileId), () => publishOverlay())
  let agentActions = createAgentActions(undefined, undefined, agentFeedback)
  let agentUnlockTimers = new Map<string, () => void>()
  let agentInputOverrides = createAgentInputOverrides(paneId => { refreshAgentInputLock(paneId); publish() })
  let agentInputDue = (paneId: string) => { let actor = activeAgents.get(paneId); return !!actor && (actor.pending > 0 || Date.now() - actor.lastUsed < agentFeedback().inputUnlockMs) }
  let agentInputLocked = (paneId: string) => !!currentPane(paneId) && managedConnection(currentPane(paneId)!) || !agentInputOverrides.has(currentPane(paneId)) && agentInputDue(paneId)
  let refreshAgentInputLock = (paneId: string) => tabs.get(paneId)?.inputLock?.setLocked(agentInputLocked(paneId))
  let scheduleUnlock = (paneId: string, lastUsed: number) => {
    agentUnlockTimers.get(paneId)?.()
    agentUnlockTimers.set(paneId, scheduleAgentInputUnlock(lastUsed, () => {
      agentUnlockTimers.delete(paneId)
      let actor = activeAgents.get(paneId)
      if (actor && !actor.pending && !agentInputDue(paneId) && Date.now() - actor.lastUsed >= 60000) activeAgents.delete(paneId)
      refreshAgentInputLock(paneId); publish()
    }, agentFeedback().inputUnlockMs))
  }
  let agentCommands = new Set(['navigate', 'wait', 'dom', 'eval', 'click', 'type', 'key', 'screenshot', 'cdp', 'back', 'forward', 'reload', 'hard-reload', 'scroll', 'history.go-to', 'forms.inspect', 'forms.fill', 'plugin.run'])
  let recordSessionActivity = (paneId: string, notify = true) => {
    let session = model.sessions.find(session => session.windows.some(window => window.panes.some(pane => pane.id === paneId)))
    if (!session || Date.now() - (session.lastActivityAt ?? 0) < 1000) return
    session.lastActivityAt = Date.now()
    save(notify)
  }
  let touchAgent = (actor: { paneId: string } & ReturnType<typeof agentInfo>, pane: Pane) => {
    if (currentPane(actor.paneId) !== pane) return
    let current = activeAgents.get(actor.paneId) ?? { paneId: actor.paneId, lastUsed: Date.now(), pending: 0 }
    updateAgentInfo(current, actor); current.lastUsed = Date.now()
    pane.lastUsedBy = 'agent'; pane.lastAgentInteraction = { ...structuredClone(agentInfo(current)), lastUsed: current.lastUsed }; save(false)
    recordSessionActivity(actor.paneId, false)
    activeAgents.set(actor.paneId, current); refreshAgentInputLock(actor.paneId); agentStatePublisher.request()
    scheduleUnlock(actor.paneId, current.lastUsed)
    let expire = setTimeout(() => { if (activeAgents.get(current.paneId) === current && !current.pending && !agentInputDue(current.paneId) && Date.now() - current.lastUsed >= 60_000) { activeAgents.delete(current.paneId); publish() } }, 60_000)
    expire.unref()
  }
  let automatedNavigations = new Map<string, { paneId: string } & ReturnType<typeof agentInfo>>()
  let trackAutomatedNavigation = (paneId: string) => { let { pane } = paneById(model, paneId); let actor = { paneId, ...agentInfo(pane) }; automatedNavigations.set(paneId, actor); return actor }
  let completeAutomatedNavigation = (pane: Pane, url: string) => {
    let paneId = pane.id
    if (currentPane(paneId) !== pane) return
    let actor = automatedNavigations.get(paneId)
    if (!actor || url === 'about:blank') return
    automatedNavigations.delete(paneId)
    try { automationSafety?.complete(pane.profileId, actor, url); pane.lastActivityAt = Date.now(); touchAgent(actor, pane) }
    catch (error) { reportError(error); publish() }
  }
  let automationSafety: ReturnType<typeof createAutomationSafety> | undefined
  let tabAutomation = new Map<string, string>()
  let documents = new Map<string, number>()
  let pluginContext = (target: PluginContext): PluginContext => {
    let client = target.clientId ? model.clients.find(client => client.id === target.clientId) : undefined
    let tabId = target.paneId ?? (client?.paneId ? paneById(model, client.paneId).pane.id : undefined)
    if (!tabId) return { clientId: client?.id, scrolling: { ...(configuration?.scrolling ?? DEFAULT_SCROLLING) } }
    let { tab, pane, window, session } = tabById(model, tabId)
    let contents = tabs.get(tabId)?.contents
    return { ...agentInfo(pane), ...agentInfo(target), scrolling: { ...(configuration?.scrolling ?? DEFAULT_SCROLLING) }, clientId: target.clientId, sessionId: session.id, windowId: window.id, paneId: pane.id, profileId: pane.profileId, agentId: target.agentId ?? pane.agentId, documentId: `${tabId}:${documents.get(tabId) ?? 0}`, url: contents?.isDestroyed() === false ? contents.getURL() : tab.url }
  }
  let pluginSelected = (context: PluginContext) => {
    let client = model.clients.find(client => client.id === context.clientId)
    if (!client || client.windowId !== context.windowId || client.paneId !== context.paneId) return false
    return !!client.paneId && paneById(model, client.paneId).pane.id === context.paneId
  }
  let pluginInteractive = (context: PluginContext) => pluginSelected(context) && context.clientId === focusedClientId && clients.get(context.clientId!)?.window.isFocused() === true
  let accessibilityPreference = false
  let visualScheduled = false
  let snapshotPending = new Map<string, Promise<void>>()
  let remotePreviewsEnabled = false
  let settingsFile = path.join(dataDirectory, 'settings.json')
  let grantFile = path.join(dataDirectory, 'permissions.json')
  let savePermissionGrants = () => writeAtomic(grantFile, JSON.stringify([...permissionGrants].filter(([key]) => !key.startsWith('private:'))))
  let readSettings = async () => {
    try { let settings = JSON.parse(await fs.readFile(settingsFile, 'utf8')); if (typeof settings.prefixKey === 'string') legacyPrefix = `Ctrl+${settings.prefixKey.toUpperCase()}` } catch { /* Defaults on first launch. */ }
    try { permissionGrants = new Map(JSON.parse(await fs.readFile(grantFile, 'utf8'))) } catch { /* Default deny until requested. */ }
  }
  let settingsReady = readSettings()

  let selectedOverlayTabs = new Map<string, string>(), newestOverlayRuns = new Map<string, string>()
  let pluginOverlayBounds = new Map<string, PluginOverlayBounds>(), pluginOverlayZoom = new Map<string, number>()
  let pluginOverlayAreas = new Map<string, Bounds>()
  let dismissedPluginOverlays = new Set<string>(), pluginOverlayRuns = new Map<string, { id: string; ended: boolean; failed: boolean }>()
  let collapseAgentOverlay = (key: string) => {
    let bounds = pluginOverlayBounds.get(key)
    if (selectedOverlayTabs.get(key) === 'agent' && bounds && !bounds.collapsed) pluginOverlayBounds.set(key, { ...bounds, collapsed: true, compact: false })
  }
  let setAgentInputOverride = (clientId: string, pane: Pane, enabled: boolean) => {
    let expiresAt = agentInputOverrides.set(pane, enabled)
    if (enabled) collapseAgentOverlay(clientId + ':' + pane.id)
    return expiresAt
  }
  let overlayAgent = (pane: Pane): PaneOverlayAgent | undefined => {
    let active = activeAgents.get(pane.id)
    let visible = virtualMouse.isVisible(pane.id)
    if (!visible && !(active && (agentInputDue(pane.id) || Date.now() - active.lastUsed < 60_000))) return
    let actor = active ?? pane.lastAgentInteraction ?? pane
    let locked = agentInputLocked(pane.id), overridden = agentInputOverrides.has(pane)
    return {
      agentId: pane.agentId, name: actor.agentName || actor.agentId || 'Agent', purpose: actor.agentPurpose || '',
      locked, overridden, overridable: (locked || overridden) && !managedConnection(pane),
      cursor: visible ? 'visible' : virtualMouse.hiddenTabs.has(pane.id) ? 'hidden' : undefined
    }
  }
  let overlayForClient = (clientId: string, paneId = model.clients.find(client => client.id === clientId)?.paneId) => {
    let client = model.clients.find(client => client.id === clientId), owner = clients.get(clientId)
    if (!client || !paneId || !owner || !visiblePaneIds(client).includes(paneId)) return
    let values = (plugins?.overlays(paneId) ?? []).filter(value => !dismissedPluginOverlays.has(clientId + ':' + value.runId))
    let area = floatBounds(client, paneId) ?? owner.bounds.find(bounds => bounds.paneId === paneId)
    if (!area || area.width < 1 || area.height < 1) return
    let pane = paneById(model, paneId).pane
    let key = clientId + ':' + paneId
    let agent = overlayAgent(pane)
    if (!agent) collapseAgentOverlay(key)
    let size = fixedViewport(paneId)
    let viewport = size ? { ...size, zoom: pane.zoom || 1, panning: viewportPanModes.has(paneId), recent: model.recentViewports ?? [] } : undefined
    let tabs: NonNullable<import('../shared/plugin-overlay').PluginOverlayState['tabs']> = values.map(value => ({ id: value.runId, title: value.content.decision ? 'BMUX Accounts' : value.content.title, icon: value.content.icon ?? (value.content.decision ? 'accounts' : 'plugin') }))
    if (agent) tabs.push({ id: 'agent', title: 'Agent control', icon: 'agent' })
    if (viewport) tabs.push({ id: 'viewport', title: 'Locked viewport', icon: 'viewport' })
    if (!tabs.length) return
    let newest = values[0]?.runId
    if (newest && newestOverlayRuns.get(key) !== newest) selectedOverlayTabs.set(key, newest)
    if (newest) newestOverlayRuns.set(key, newest)
    else newestOverlayRuns.delete(key)
    let selectedTab = tabs.find(tab => tab.id === selectedOverlayTabs.get(key))?.id ?? tabs[0].id
    selectedOverlayTabs.set(key, selectedTab)
    let value = values.find(value => value.runId === selectedTab) ?? { runId: 'pane:' + paneId, paneId, ended: false, error: undefined, content: { title: tabs.find(tab => tab.id === selectedTab)!.title, subtitle: '', status: '', nodes: [], metrics: '', details: [], controls: [] } as PluginOverlayContent }
    let zoom = pluginOverlayZoom.get(key) ?? 1, preferred = pluginOverlayBounds.get(key)
    let bounds = fitPluginOverlay(preferred ?? (values.length ? undefined : { x: area.x + area.width - 384 * zoom - 12 * zoom, y: area.y + 12 * zoom, width: 384, height: 600, collapsed: true }), area, zoom, pluginOverlayAreas.get(key))
    pluginOverlayAreas.set(key, { ...area })
    let previous = pluginOverlayRuns.get(key + ':' + value.runId)
    let failed = Boolean(value.error || value.content.error)
    if (values.some(item => item.runId === selectedTab) && (previous?.id !== value.runId || value.ended && !previous?.ended || failed && !previous?.failed)) bounds = fitPluginOverlay({ ...bounds, collapsed: value.ended && !failed, compact: failed ? false : bounds.compact }, area, zoom)
    pluginOverlayRuns.set(key + ':' + value.runId, { id: value.runId, ended: value.ended, failed })
    pluginOverlayBounds.set(key, { ...bounds, width: preferred?.width ?? 384, height: preferred?.height ?? 600 })
    // A collapsed dock owns only its buttons, leaving the rest of the page exposed.
    if (bounds.collapsed) { let right = bounds.x + bounds.width * zoom, width = collapsedOverlayWidth(bounds, tabs.length, agent); bounds = { ...bounds, width, x: right - width * zoom } }
    return { ...value, bounds, zoom, tabs, selectedTab, agent, viewport }
  }

  let deliverOverlay = createPluginOverlayDelivery((contents: WebContents, overlay) => contents.send('plugin-overlay', overlay))
  let overlayState = (clientId: string, contentsId?: number) => {
    let paneId = [...(clients.get(clientId)?.pluginOverlays ?? [])].find(([, view]) => view.webContents.id === contentsId)?.[0]
    let overlay = overlayForClient(clientId, paneId)
    if (paneId || !overlay || !overlay.runId.startsWith('pane:')) return overlay
    let plugin = plugins?.overlays(overlay.paneId).find(value => overlay.tabs.some(tab => tab.id === value.runId))
    return plugin ? { ...overlay, ...plugin } : undefined
  }
  let refreshPluginOverlay = (clientId: string, owner: LiveClient) => {
    let client = model.clients.find(client => client.id === clientId)
    let panes = client ? visiblePaneIds(client) : []
    for (let paneId of new Set([...owner.pluginOverlays.keys(), ...panes])) {
      let overlay = panes.includes(paneId) ? overlayForClient(clientId, paneId) : undefined
      let view = owner.pluginOverlays.get(paneId)
      if (!overlay || overlays.has(clientId) || owner.window.isDestroyed() || !owner.window.isVisible()) {
        if (view) {
          view.setVisible(false)
          if (!owner.window.isDestroyed() && owner.window.contentView.children.includes(view)) owner.window.contentView.removeChildView(view)
        }
        if (view && !walkPanes(model).some(item => item.pane.id === paneId)) {
          owner.pluginOverlays.delete(paneId)
          if (!view.webContents.isDestroyed()) view.webContents.close()
        }
        continue
      }
      if (!view) {
        view = new WebContentsView({ webPreferences: { partition: `bmux-plugin-overlay:${clientId}:${paneId}`, preload: path.join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false } })
        owner.pluginOverlays.set(paneId, view); view.setVisible(false); view.setBorderRadius(OVERLAY_RADIUS)
        installKeys(view.webContents)
        view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
        view.webContents.on('will-navigate', event => event.preventDefault())
        let contents = view.webContents
        let loading = process.env.ELECTRON_RENDERER_URL ? contents.loadURL(process.env.ELECTRON_RENDERER_URL + '#plugin-overlay') : contents.loadFile(path.join(import.meta.dirname, '../renderer/index.html'), { hash: 'plugin-overlay' })
        void loading.then(() => { if (!contents.isDestroyed()) { refreshPluginOverlay(clientId, owner); publish() } }).catch(reportError)
      }
      if (view.webContents.isLoading()) continue
      deliverOverlay(view.webContents, overlay)
      setPluginOverlayGeometry(view, { x: overlay.bounds.x, y: overlay.bounds.y, width: Math.max(1, Math.round(overlay.bounds.width * overlay.zoom)), height: Math.max(1, Math.round(pluginOverlayHeight(overlay.bounds) * overlay.zoom)) }, overlay.zoom)
      if (!owner.window.contentView.children.includes(view)) {
        owner.window.contentView.addChildView(view)
        // Overlay delivery also runs outside reconciliation, including after a view loads.
        if (owner.floats.size) void scheduleVisuals()
      }
      if (!view.getVisible()) view.setVisible(true)
    }
  }
  let state = (clientId = '', contentsId?: number): PublicState => ({ browseRecording: { ...(configuration?.browseRecording ?? { enabled: true, manual: true }), error: browseRecorder.error }, extensionToolbar: extensions.toolbar(), nativePagePanes: [...tabs].filter(([, live]) => live.parent === clients.get(clientId)?.window && !live.disposed && live.view.getVisible()).map(([pane]) => pane), viewportPanModes: [...viewportPanModes], pluginOverlay: overlayState(clientId, contentsId), remotePreviews: configuration?.remotePreviews ?? DEFAULT_REMOTE_PREVIEWS, remoteViews: Object.fromEntries([...remotePages].flatMap(([pane, remote]) => remote.view ? [[pane, remote.view]] : [])), remoteSizes: Object.fromEntries([...remoteSizes].map(([pane, size]) => [pane, { width: size.width, height: size.height }])), dialogPrompt: dialogPrompts.get(clientId)?.prompt, agentFeedback: agentFeedback(), automationAgents: configuration?.automation.agents ?? DEFAULT_AGENTS, hiddenAgentCursors: [...virtualMouse.hiddenTabs], lockedAgentPanes: [...new Set([...activeAgents.keys(), ...walkPanes(model).filter(item => managedConnection(item.pane)).map(item => item.pane.id)])].filter(agentInputLocked), agentLockOverrides: agentInputOverrides.status(), activeAgents: [...activeAgents.values()].filter(actor => (actor.pending > 0 || agentInputDue(actor.paneId) || Date.now() - actor.lastUsed < 60_000) && model.sessions.some(session => session.windows.some(window => window.panes.some(pane => pane.id === actor.paneId)))), automationSafety: automationSafety?.status(), dismissedPermissions: [...(clients.get(clientId)?.dismissedPermissions ?? [])], remoteControl: Object.fromEntries(model.sessions.map(session => [session.id, controls.get(session.id)])), searchApps: configuration?.searchApps ?? DEFAULT_SEARCH_APPS, memory: configuration?.memory ?? DEFAULT_MEMORY, security, fingerprintScope: fingerprints.scope(), fingerprintConflicts: fingerprints.conflicts(), findResults, browserTools: toolsState(), plugins: plugins?.list().map(plugin => ({...plugin,sent:plugin.category === 'Social Media' ? socialHooks?.sent(plugin.id) : undefined})), pluginRuns: plugins?.runs(), pluginPrompt: clientId ? plugins?.prompt(clientId) : undefined, bookmarkPlugins, bookmarkPluginErrors: bookmarkPluginPages?.errors(), bookmarkParameters, model: { ...model, fingerprints: fingerprints.profiles(), fingerprintSync: undefined }, clientId, focusedClientId, snapshots, crashes, navigationProxyHints: navigationProxyHints.hints, loading, audio, favicons, pendingUrls: Object.fromEntries([...tabs].flatMap(([tabId, live]) => live.pendingUrl ? [[tabId, live.pendingUrl]] : [])), navigation: Object.fromEntries([...tabs].flatMap(([tabId, live]) => live.contents.isDestroyed() ? [] : [[tabId, { activeIndex: live.contents.navigationHistory.getActiveIndex(), entries: live.contents.navigationHistory.getAllEntries().map(({ title, url }) => ({ title, url })) }]])), keyboard: configuration?.keyboard ?? DEFAULT_KEYBOARD, clickMode: configuration?.clickMode ?? DEFAULT_CLICK_MODE, clickModeState: clickMode.status(clientId), configPath: configuration?.path ?? configPath(dataDirectory), configError: configuration?.error ?? null, startupNotice, accessibility: configuration?.accessibility ?? false, statusBar: configuration?.statusBar ?? 'top', buildInfo, showBuildId: configuration?.showBuildId ?? false, showTabCloseButtons: configuration?.showTabCloseButtons ?? false, sound: configuration?.sound ?? 'allow', showDarkModeButton: configuration?.showDarkModeButton ?? false, vimEditing: configuration?.vimEditing ?? true, labs: configuration?.labs ?? { pageMotions: false }, permissions: [...permissions.values()].map(({ replies: _replies, ...request }) => request), downloads, profileCaches, profileProxyTests, profileProxyFailures })
  let updateLinkPreview = (clientId: string, live: LiveClient) => {
    let client = model.clients.find(client => client.id === clientId)
    let target = live.linkTabId ? walkPanes(model).find(({ pane }) => pane.id === live.linkTabId) : undefined
    let reported = live.bounds.find(bounds => bounds.paneId === live.linkTabId)
    let bounds = live.linkTabId ? (client && target ? floatBounds(client, target.pane.id) : undefined) ?? reported?.paneBounds ?? reported : undefined
    let page = live.linkTabId ? tabs.get(live.linkTabId) : undefined
    let visible = !!live.linkUrl && !!client && !overlays.has(clientId) && page?.parent === live.window && target?.session.id === client.sessionId && target.window.id === client.windowId && target.pane.id === live.linkTabId && !!bounds
    if (!visible || !bounds) { live.linkPreview.setVisible(false); return }
    live.linkPreview.webContents.send('link-preview', live.linkUrl)
    let inset = client && target && floatBounds(client, target.pane.id) ? FLOAT_CONTENT_INSET : 0
    live.linkPreview.setBounds({ x: Math.round(bounds.x + inset), y: Math.round(bounds.y + bounds.height - 26 - inset), width: Math.max(1, Math.min(520, Math.round(bounds.width - inset * 2))), height: 26 })
    if (live.window.contentView.children.at(-1) !== live.linkPreview) live.window.contentView.addChildView(live.linkPreview)
    live.linkPreview.setVisible(true)
  }
  let publish = () => {
    agentStatePublisher.cancel()
    if (publishTimer || shuttingDown) return
    publishTimer = setTimeout(() => {
      publishTimer = undefined
      for (let [clientId, live] of clients) if (!live.chrome.webContents.isDestroyed()) {
        live.dismissedPermissions = new Set([...live.dismissedPermissions].filter(id => permissions.has(id)))
        refreshPluginOverlay(clientId, live)
        let current = state(clientId)
        live.chrome.webContents.send('state', current)
        for (let frame of live.floats.values()) if (!frame.webContents.isDestroyed()) frame.webContents.send('state', current)
        updateLinkPreview(clientId, live)
      }
    }, 30)
  }
  let publishOverlay = () => {
    if (overlayPublishTimer || shuttingDown) return
    overlayPublishTimer = setTimeout(() => {
      overlayPublishTimer = undefined
      for (let [clientId, live] of clients) if (!live.chrome.webContents.isDestroyed()) {
        refreshPluginOverlay(clientId, live)
        deliverOverlay(live.chrome.webContents, overlayForClient(clientId))
      }
    }, 30)
  }
  publishClickMode = publish
  let save = (notify = true) => {
    for (let session of model.sessions.filter(session => !session.remote)) for (let window of session.windows) {
      let viewers = model.clients.filter(client => client.windowId === window.id)
      let viewer = viewers.find(client => client.id === focusedClientId) ?? viewers[0]
      updateAutomaticWindowName(window, viewer?.paneId ?? undefined)
    }
    plugins?.reconcile()
    clearTimeout(persistTimer)
    persistTimer = setTimeout(() => { if (!shuttingDown) writeModel(dataDirectory, model, bookmarkFile) }, 150)
    if (notify) publish()
  }
  let recordWindowVisit = (clientId: string) => {
    let client = model.clients.find(client => client.id === clientId)
    if (!client || clientId !== focusedClientId || !clients.get(clientId)?.window.isFocused()) return
    let window = model.sessions.find(session => session.id === client.sessionId)?.windows.find(window => window.id === client.windowId)
    if (!window || Date.now() - (window.lastVisitedAt ?? 0) < 1000) return
    window.lastVisitedAt = Date.now()
    save()
  }
  let serializeTab = <T>(tabId: string, operation: () => Promise<T>): Promise<T> => {
    let prior = tabQueues.get(tabId) ?? Promise.resolve()
    let next = prior.catch(() => undefined).then(() => { assertAgentTarget(tabId); return operation() })
    tabQueues.set(tabId, next)
    void next.finally(() => { if (tabQueues.get(tabId) === next) tabQueues.delete(tabId) }).catch(() => undefined)
    return next
  }
  let parkHost = (profileId: string) => {
    let host = hosts.get(profileId)
    if (host && !host.isDestroyed()) return host
    host = new BaseWindow({ show: false, focusable: false, skipTaskbar: true, width: 1280, height: 900, hiddenInMissionControl: true })
    // App activation and native dialogs can expose a window created with show:false.
    // Parking hosts own background pages, never a user-facing browser surface.
    let parkingWindow = host
    host.on('show', () => { if (!parkingWindow.isDestroyed()) parkingWindow.hide() })
    filePickers.watchWindow(host)
    hosts.set(profileId, host)
    return host
  }
  let privateStorageRoot = path.join(dataDirectory, 'private-sessions')
  let privateStoragePath = (sessionId: string, profileId: string) => path.join(privateStorageRoot, sessionId, profileId)
  let configureSessionIdentity = (profileId: string, persona?: DevicePersona, privateSessionId?: string) => {
    let key = privateSessionId ? `private:${privateSessionId}:${profileId}` : profileId
    let browser = privateSessionId ? electronSession.fromPath(privateStoragePath(privateSessionId, profileId)) : electronSession.fromPartition(`persist:${profileId}`)
    if (!defaultUserAgents.has(key)) defaultUserAgents.set(key, browser.getUserAgent())
    let seal = !privateSessionId ? Object.values(model.accountSeals ?? {}).find(seal => seal.identity.connectionId === profileId) : undefined
    browser.setUserAgent(seal?.userAgent ?? (persona ? deviceUserAgent(persona) : defaultUserAgents.get(key)!), seal?.locale ?? persona?.locale)
    return browser
  }
  let profileCacheSessions = (connectionId: string) => {
    let profile = model.profiles.find(profile => profile.id === connectionId || profile.connections?.some(connection => connection.id === connectionId))!
    return { profile, sessions: (profile.connections ?? [{ id: profile.id }]).map(connection => electronSession.fromPartition(`persist:${connection.id}`)) }
  }
  let maintainCache = async (profileId: string, force = false) => {
    let { profile, sessions } = profileCacheSessions(profileId)
    let last = lastCacheChecks.get(profile.id) ?? 0
    if (!force && Date.now() - last < 30 * 60 * 1000) return
    lastCacheChecks.set(profile.id, Date.now())
    let limit = 256 * 1024 * 1024, bytes = (await Promise.all(sessions.map(browser => browser.getCacheSize()))).reduce((sum, size) => sum + size, 0)
    if (bytes > limit) { await Promise.all(sessions.map(browser => browser.clearCache())); bytes = 0 }
    profileCaches = { ...profileCaches, [profile.id]: { bytes, limit, checkedAt: Date.now() } }
    publish()
  }
  let proxySettings = (args: Record<string, unknown>, profile: Model['profiles'][number]) => {
    let proxy = parseProfileProxy({ protocol: args.protocol, host: args.host, port: args.port, authenticated: args.authenticated })
    let username = typeof args.username === 'string' ? args.username : '', password = typeof args.password === 'string' ? args.password : ''
    let credentialProfile = args.credentialProfile === '' ? undefined : args.credentialProfile ? connectionProfile(model, String(args.credentialProfile)) : connectionProfile(model, defaultConnectionId(profile))
    let savedCredentials = proxy.authenticated && credentialProfile?.proxy?.authenticated ? proxyCredentials.get(credentialProfile.id) : undefined
    if (proxy.authenticated && password && !username) throw new Error('Enter both proxy username and password')
    if (proxy.authenticated && username && !password && username !== savedCredentials?.username) throw new Error('Enter a password for this username')
    let replacement = username && password ? { username, password } : savedCredentials
    if (proxy.authenticated && !replacement) throw new Error('Proxy username and password are required')
    return { proxy, replacement }
  }
  let applyProfileNetwork = async (profileId: string, override?: ReturnType<typeof parseProfileProxy> | null, replacement?: ProxyCredentials) => {
    let proxy = hostProxy ?? (override === undefined ? connectionProfile(model, profileId).proxy : override ?? undefined)
    let browser = electronSession.fromPartition(`persist:${profileId}`)
    if (proxy) {
      let relay = await proxyRelays.create(profileId, proxy, replacement)
      await browser.setProxy({ mode: 'fixed_servers', proxyRules: `http://${relay.host}:${relay.port}`, proxyBypassRules: '<-loopback>' })
      appliedProfileProxies.add(profileId)
    } else {
      await browser.setProxy({ mode: 'system' })
      await proxyRelays.close(profileId)
      appliedProfileProxies.delete(profileId)
    }
    await browser.clearAuthCache()
    await browser.closeAllConnections()
  }
  let testProfileProxy = async (profileId: string) => {
    let relay = proxyRelays.get(profileId)
    if (!relay) throw new Error('Profile proxy is unavailable')
    return testProxyRelay(relay, process.env.BMUX_PROXY_TEST_URL ?? 'https://ipwho.is/')
  }

  let releaseProfileNetwork = (profileId: string) => {
    let blocked = blockedProfileNetworks.get(profileId)
    blockedProfileNetworks.delete(profileId)
    blocked?.continue()
  }
  let waitForProfileProxyRecovery = (profileId: string, error: unknown) => {
    let blocked = blockedProfileNetworks.get(profileId)
    if (!blocked) {
      let proceed!: () => void
      let wait = new Promise<void>(resolve => { proceed = resolve })
      blocked = { wait, continue: proceed }
      blockedProfileNetworks.set(profileId, blocked)
    }
    delete profileProxyTests[profileId]
    profileProxyFailures = { ...profileProxyFailures, [profileId]: { error: errorText(error), failedAt: Date.now() } }
    proxyRecovery.schedule(profileId)
    publish()
    return blocked.wait
  }
  let acceptProfileProxyTest = (profileId: string, result: Awaited<ReturnType<typeof testProfileProxy>>) => {
    proxyRecovery.cancel(profileId)
    profileProxyTests = { ...profileProxyTests, [profileId]: result }
    if (profileProxyFailures[profileId]) { let next = { ...profileProxyFailures }; delete next[profileId]; profileProxyFailures = next }
    releaseProfileNetwork(profileId)
    publish()
    return result
  }
  let verifyProfileProxy = async (profileId: string) => acceptProfileProxyTest(profileId, await testProfileProxy(profileId))
  let proxyRecovery = createProxyRecovery(async profileId => {
    let failure = profileProxyFailures[profileId]
    if (!failure || shuttingDown) return true
    profileProxyFailures = { ...profileProxyFailures, [profileId]: { ...failure, retrying: true } }
    publish()
    try {
      if (!appliedProfileProxies.has(profileId)) await applyProfileNetwork(profileId)
      let result = await testProfileProxy(profileId)
      if (!shuttingDown && profileProxyFailures[profileId]) acceptProfileProxyTest(profileId, result)
      return true
    } catch (error) {
      if (profileProxyFailures[profileId]) {
        profileProxyFailures = { ...profileProxyFailures, [profileId]: { error: errorText(error), failedAt: Date.now() } }
        publish()
      }
      return false
    }
  })
  let proxyNavigationRecovery = createProxyNavigationRecovery(async connection => {
    if (shuttingDown) return false
    await testProfileProxy(connection)
    return true
  }, async (pane, url) => {
    let live = tabs.get(pane)
    if (!live || !isLiveTabOpen(live) || !crashes[pane] || shuttingDown) { proxyNavigationRecovery.clear(pane); return }
    await guardedLoad(live, url)
  })
  let browserSession = (profileId: string, privateSessionId?: string) => {
    if (accountBlocked(profileId)) throw new Error('ACCOUNT_HOST_INACTIVE')
    let profile = connectionProfile(model, profileId)
    let key = privateSessionId ? `private:${privateSessionId}:${profileId}` : profileId
    let session = configureSessionIdentity(profile.id, undefined, privateSessionId)
    if (configuredProfiles.has(key)) return session
    if (profile.proxy || hostProxy) accountNetworkBlocks.add(session)
    configuredProfiles.add(key)
    // The sandboxed media decoder cannot always open file URLs outside temporary storage.
    session.protocol.handle('file', async request => {
      let origin = (request as Request & { initiatorOrigin?: string }).initiatorOrigin
      if (origin && origin !== 'null' && !origin.startsWith('file:')) return net.fetch(request, { bypassCustomProtocolHandlers: true })
      return await localMediaResponse(request) ?? net.fetch(request, { bypassCustomProtocolHandlers: true })
    })
    let networkReady = (async () => {
      // Cookie migration must never be reported as a proxy failure or pause navigation.
      if (!privateSessionId) await seedConnectionCookies(profileId, session).catch(() => console.warn('bmux: Could not finish copying connection cookies'))
      try {
        if (privateSessionId) {
          if (profile.proxy || hostProxy) {
            browserSession(profileId)
            await profileNetworkReady.get(profileId)
            let relay = proxyRelays.get(profileId)
            if (!relay) throw new Error('Profile proxy is unavailable')
            await session.setProxy({ mode: 'fixed_servers', proxyRules: `http://${relay.host}:${relay.port}`, proxyBypassRules: '<-loopback>' })
          } else await session.setProxy({ mode: 'system' })
        } else {
          await applyProfileNetwork(profileId)
          if (profile.proxy && !hostProxy) await verifyProfileProxy(profileId)
        }
      } catch (error) {
        if (hostProxy) throw new Error('PROXY_UNAVAILABLE')
        if (!profile.proxy || privateSessionId) throw error
        await waitForProfileProxyRecovery(profileId, error)
      }
    })()
    let ready = privateSessionId ? networkReady.then(() => extensions.attachPrivate(key, session)) : Promise.all([networkReady, maintainCache(profileId, true)]).then(() => extensions.attach(profileId, session, model.profiles.find(owner => owner.connections?.some(connection => connection.id === profileId))?.id))
    void networkReady.then(() => { if (!accountBlocked(profileId)) accountNetworkBlocks.delete(session) }).catch(() => undefined)
    profileNetworkReady.set(key, ready)
    void ready.catch(() => undefined)
    let ownerId = model.profiles.find(owner => owner.id === profileId || owner.connections?.some(connection => connection.id === profileId))!.id
    let scope = permissionScope(ownerId, privateSessionId)
    filters?.attach(session, ownerId)
    session.setPermissionCheckHandler((_contents, permission, origin, details) => {
      if (permission === 'media') {
        let device = details.mediaType
        let mediaOrigin = pageOrigin(details.securityOrigin ?? origin)
        return !!mediaOrigin && (device === 'audio' || device === 'video') && mediaAllowed(`${scope}|${mediaOrigin}|media`, device)
      }
      let normalizedOrigin = URL.canParse(origin) ? new URL(origin).origin : origin
      let known = permissionGrants.get(`${scope}|${normalizedOrigin}|${permission}`)
      if (known !== undefined) return known
      // A native file handle requires user selection. Reading an individual
      // upload must not grant directory access or permission to modify files.
      return permission === 'fileSystem' && details.fileAccessType === 'readable' && details.isDirectory === false
    })
    session.setPermissionRequestHandler((contents, permission, reply, details) => {
      let requestUrl = details.requestingUrl || contents.getURL()
      if (permission === 'media') {
        let media = details as Electron.MediaAccessPermissionRequest
        let origin = pageOrigin(media.securityOrigin ?? requestUrl)
        let devices = [...new Set(media.mediaTypes ?? [])].filter(device => device === 'audio' || device === 'video')
        let paneId = [...tabs].find(([, live]) => live.contents === contents && !live.disposed)?.[0]
        if (!origin || !devices.length || !paneId) { reply(false); return }
        let grantKey = `${scope}|${origin}|media`
        let interaction = media.isMainFrame && recentMediaInteraction(contents, origin)
        let pending = pendingMediaPermission(paneId, origin)
        if (!interaction && devices.some(device => mediaGrant(grantKey, device) === false && !pending?.mediaDevices?.includes(device))) { reply(false); return }
        if (interaction) interaction.requested = true
        let mediaDevices = devices.filter(device => !mediaAllowed(grantKey, device))
        let respond = (allowed: boolean) => {
          if (allowed) mediaTabs.add(paneId)
          reply(allowed)
        }
        if (!mediaDevices.length) { respond(true); return }
        queueMediaPermission({ paneId, origin, profileId: ownerId, privateSessionId }, mediaDevices, respond, !!interaction)
        return
      }
      let origin = URL.canParse(requestUrl) ? new URL(requestUrl).origin : 'null'
      let grantKey = `${scope}|${origin}|${permission}`
      let known = permissionGrants.get(grantKey)
      if (known !== undefined) { reply(known); return }
      let tabId = [...tabs].find(([, live]) => live.contents.id === contents.id)?.[0] ?? ''
      let request = { id: id('permission'), profileId: ownerId, origin, permission, paneId: tabId, replies: [reply], privateSessionId }
      permissions.set(request.id, request)
      publish()
    })
    session.on('select-webauthn-account', (_event, { frame, accounts }, select) => securityKeyPrompts.chooseAccount(frame ? webContents.fromFrame(frame) : undefined, accounts, select))
    session.on('will-download', (_event, item) => {
      let requestedName = path.basename(item.getFilename())
      let extension = path.extname(requestedName)
      let stem = requestedName.slice(0, requestedName.length - extension.length)
      let directory = app.getPath('downloads')
      let target = path.join(directory, requestedName)
      for (let index = 1; fsSync.existsSync(target) || downloadPaths.has(target); index++) target = path.join(directory, `${stem} (${index})${extension}`)
      let record: Download = { id: id('download'), profileId: ownerId, name: path.basename(target), path: target, state: 'progressing', received: 0, total: item.getTotalBytes(), paused: false, canResume: false, active: true }
      // Avoid a Save As dialog activating the application during bot work.
      item.setSavePath(target)
      downloadPaths.add(target)
      downloads.unshift(record)
      downloadItems.set(record.id, item)
      downloads = downloads.filter((entry, index) => entry.active || index < 100)
      let update = () => {
        record.received = item.getReceivedBytes(); record.total = item.getTotalBytes()
        record.paused = record.active && item.isPaused(); record.canResume = record.active && item.canResume()
      }
      item.on('updated', (_event, status) => { record.state = status; update(); publish() })
      item.once('done', (_event, status) => {
        record.state = status; record.active = false; update()
        downloadItems.delete(record.id); downloadPaths.delete(target); publish()
      })
      publish()
    })
    return session
  }
  let retirePrivateSession = async (sessionId: string) => {
    let prefix = `private:${sessionId}:`
    let keys = [...configuredProfiles].filter(key => key.startsWith(prefix))
    for (let key of keys) extensions.closePrivate(key)
    await Promise.all(keys.map(async key => {
      let browser = electronSession.fromPath(privateStoragePath(sessionId, key.slice(prefix.length)))
      await browser.clearStorageData()
      await browser.clearCache()
      configuredProfiles.delete(key)
      profileNetworkReady.delete(key)
    }))
    await fs.rm(path.join(privateStorageRoot, sessionId), { recursive: true, force: true })
  }
  let seedConnectionCookies = async (connectionId: string, target: Electron.Session, visited = new Set<string>()) => {
    let owner = model.profiles.find(profile => profile.connections?.some(connection => connection.id === connectionId))
    let connection = owner?.connections?.find(connection => connection.id === connectionId)
    if (!connection?.seedFrom) return
    if (visited.has(connectionId)) throw new Error('Invalid cookie source')
    visited.add(connectionId)
    let source = electronSession.fromPartition(`persist:${connection.seedFrom}`)
    await seedConnectionCookies(connection.seedFrom, source, visited)
    let rejected = await copyConnectionCookies(source.cookies, target.cookies)
    if (rejected) console.warn(`bmux: Skipped ${rejected} cookies rejected while copying a connection`)
    delete connection.seedFrom
    save()
  }
  let saveConnection = (profile: Model['profiles'][number], proxy?: ReturnType<typeof parseProfileProxy>, credentials?: ProxyCredentials, seedFrom = defaultConnectionId(profile)) => {
    let connections: NonNullable<Model['profiles'][number]['connections']> = profile.connections ?? [{ id: profile.id, ...(profile.proxy ? { proxy: { ...profile.proxy } } : {}) }]
    let saved = connections.find(connection => {
      if (JSON.stringify(connection.proxy) !== JSON.stringify(proxy)) return false
      let previous = proxy?.authenticated ? proxyCredentials.get(connection.id) : undefined
      return !proxy?.authenticated || previous?.username === credentials?.username && previous?.password === credentials?.password
    })
    if (saved) { profile.connections ??= connections; return saved.id }
    let connectionId = id('profile')
    proxyCredentials.set(connectionId, proxy?.authenticated ? credentials : undefined)
    profile.connections = connections
    profile.connections.push({ id: connectionId, ...(proxy ? { proxy } : {}), seedFrom })
    return connectionId
  }
  let saveDefaultConnection = (profile: Model['profiles'][number], proxy?: ReturnType<typeof parseProfileProxy>, credentials?: ProxyCredentials) => {
    profile.connectionId = saveConnection(profile, proxy, credentials)
    profile.proxy = proxy
    save()
    return profile
  }
  let fingerprints = createFingerprintCatalog(model, () => { writeModel(dataDirectory,model,bookmarkFile); publish() })
  type FingerprintTarget = ReturnType<typeof paneById>
  let captureFingerprint = ({ pane, window }: Pick<FingerprintTarget, 'pane' | 'window'>, name = 'Current settings', key = `fingerprint_${randomUUID()}`) => parseFingerprint({
    version: 1, id: key, name, device: pane.device,
    proxy: hostProxy ?? connectionProfile(model,paneConnectionId(pane)).proxy,
    viewport: window.lockedViewports?.[pane.id],
  })
  let profileFingerprint = (profile: Model['profiles'][number]): FingerprintLock | undefined => {
    let lock = profile.fingerprintLock
    if (!lock) return
    return { ...lock, value: lock.scope === fingerprints.scope() ? fingerprints.find(lock.value.id) ?? lock.value : lock.value }
  }
  let prepareFingerprint = (pane: FingerprintTarget['pane'], value: FingerprintProfile, replacement?: ProxyCredentials) => {
    let profile = resolve(model.profiles,pane.profileId,'Profile')
    if (value.proxy) value = { ...value, proxy: parseProfileProxy(value.proxy) }
    if (hostProxy && !sameFingerprintProxy(hostProxy,value.proxy)) throw new Error('FINGERPRINT_HOST_PROXY_REQUIRED')
    if (replacement && (hostProxy || !value.proxy?.authenticated || !credentialEncryption.available())) throw new Error('FINGERPRINT_PROXY_CREDENTIALS_UNAVAILABLE')
    let credentials = value.proxy?.authenticated && !hostProxy
      ? replacement ?? [connectionProfile(model,paneConnectionId(pane)), ...model.profiles.flatMap(item => item.connections ?? [{ id:item.id,proxy:item.proxy }])]
        .filter(item => sameFingerprintProxy(item.proxy,value.proxy)).map(item => proxyCredentials.get(item.id)).find(Boolean)
      : undefined
    if (value.proxy?.authenticated && !credentials && !hostProxy) throw new Error('FINGERPRINT_PROXY_CREDENTIALS_REQUIRED')
    return () => hostProxy ? paneConnectionId(pane) : saveConnection(profile,value.proxy,credentials,paneConnectionId(pane))
  }
  let setFingerprint = ({ pane, window }: Pick<FingerprintTarget, 'pane' | 'window'>, lock: FingerprintLock, connection: string) => {
    let { value, scope } = lock
    pane.connectionId = connection
    if (value.device) pane.device = structuredClone(value.device)
    else delete pane.device
    if (value.viewport) { window.lockedViewports ??= {}; window.lockedViewports[pane.id] = { ...value.viewport } }
    else if (window.lockedViewports) { delete window.lockedViewports[pane.id]; if (!Object.keys(window.lockedViewports).length) delete window.lockedViewports }
    pane.fingerprint = { scope, id:value.id, settings:fingerprintSettings(value) }
  }
  let initializeFingerprint = (window: InternalWindow, pane: FingerprintTarget['pane']) => {
    let lock = profileFingerprint(resolve(model.profiles,pane.profileId,'Profile'))
    if (lock) setFingerprint({ pane,window },lock,prepareFingerprint(pane,lock.value)())
  }
  let fingerprintCaptures = new Map<string, Set<Awaited<ReturnType<typeof createRemoteCapture>>>>()
  let pendingFingerprintRefresh = new Set<string>()
  let beginFingerprintRefresh = (pane: string) => {
    pendingFingerprintRefresh.add(pane)
    for (let capture of fingerprintCaptures.get(pane) ?? []) capture.replaceSource()
  }
  let finishFingerprintRefresh = async (pane: string) => {
    if (!pendingFingerprintRefresh.delete(pane)) return
    let captures = fingerprintCaptures.get(pane)
    if (!captures?.size) return
    try {
      let live = await ensureLiveTab(pane)
      for (let capture of captures) capture.replaceSource(live.contents)
    } catch (error) {
      let live = tabs.get(pane)
      for (let capture of captures) {
        if (live && !live.contents.isDestroyed()) capture.replaceSource(live.contents)
        else capture.close()
      }
      throw error
    }
  }
  let fingerprintRefreshes = new Map<string, Promise<unknown>>()
  let prepareFingerprintApply = (target: FingerprintTarget, lock: FingerprintLock, owner?: string, generation?: number, replacement?: ProxyCredentials) => {
    let { pane,session } = target
    if (session.remote || session.ephemeral || accountBlocked(paneConnectionId(pane))) throw new Error('TARGET_UNAVAILABLE')
    controls.assert(session.id,owner,generation)
    assertAccountMutation(model,'fingerprint.apply',{ pane:pane.id })
    assertAccountMutation(model,'profile.device.set',{ pane:pane.id })
    if (!replacement && fingerprintSettings(captureFingerprint(target)) === fingerprintSettings(lock.value)) return () => {
      pane.fingerprint = { scope:lock.scope,id:lock.value.id,settings:fingerprintSettings(lock.value) }
    }
    let connection = prepareFingerprint(pane,lock.value,replacement)
    return () => {
      let connectionId = connection()
      beginFingerprintRefresh(pane.id)
      disposeTab(pane.id)
      setFingerprint(target,lock,connectionId)
      remoteSizes.delete(pane.id)
      previewCache.remove(pane.id)
    }
  }
  let applyFingerprint = (target: FingerprintTarget, lock: FingerprintLock, owner?: string, generation?: number, onApply?: () => void, replacement?: ProxyCredentials) => {
    let pane = target.pane.id
    let apply = async () => {
      let current = paneById(model,pane)
      if (current.pane !== target.pane || current.session !== target.session || current.window !== target.window) throw new Error('TARGET_UNAVAILABLE')
      prepareFingerprintApply(target,lock,owner,generation,replacement)()
      onApply?.()
      writeModel(dataDirectory,model,bookmarkFile)
      changed()
      try { await visualQueue } finally { await finishFingerprintRefresh(pane) }
      return target.pane
    }
    let previous = fingerprintRefreshes.get(pane)
    let operation = previous ? previous.catch(() => undefined).then(apply) : apply()
    fingerprintRefreshes.set(pane,operation)
    void operation.finally(() => { if (fingerprintRefreshes.get(pane) === operation) fingerprintRefreshes.delete(pane) }).catch(() => undefined)
    return operation
  }
  let automationPointerTabs = new Set<string>()
  let runAgentAction = <T>(pane: string, method: string, args: Record<string, unknown>, operation: () => Promise<T>, owner = String(args.agentId ?? '')) => {
    if (humanInput.getStore()) return operation()
    assertAgentTarget(pane)
    let original = paneById(model, pane).pane
    let urls = () => {
      assertAgentTarget(pane)
      let live = tabs.get(pane), { tab, session } = tabById(model, pane), target = automationTargetUrl(method, args)
      let current = live && !live.contents.isDestroyed() ? live.contents.getURL() : ''
      if (!current || current === 'about:blank' && tab.url !== 'about:blank') current = live?.pendingUrl ?? tab.url
      return [current, ...(live?.pendingUrl ? [live.pendingUrl] : []), ...(target ? [normalizeUrl(target, searchAppForSession(session))] : [])]
    }
    websiteLocks.assertAvailable(original.profileId, urls(), pluginCommand.getStore()?.runId)
    return agentTarget.run(original, () => agentActions.run(pane, original.profileId, urls, async () => {
      assertAgentTarget(pane)
      websiteLocks.assertAvailable(original.profileId, urls(), pluginCommand.getStore()?.runId)
      let result = await operation()
      if (!readsPage(method, args) && currentPane(pane) === original) { original.lastActivityAt = Date.now(); save(); publish() }
      return result
    }, agentActionInput(method, args, owner), readsPage(method, args), pluginCommand.getStore()?.pacing !== 'plugin')).finally(() => { if (remotePreviewsEnabled && currentPane(pane) === original) previewRefresh.request(pane) })
  }
  let readAutomationPage = <T>(tabId: string, read: () => Promise<T>): Promise<T> => {
    if (humanInput.getStore()) return read()
    let live = tabs.get(tabId), document = documents.get(tabId)
    if (!live || live.contents.isDestroyed() || live.contents.isCrashed()) return read()
    return withAgentReading(async (method, params) => {
      if (live.contents.isDestroyed() || live.contents.isCrashed()) return
      let debuggerApi = live.contents.debugger
      if (!debuggerApi.isAttached()) debuggerApi.attach('1.3')
      return debuggerApi.sendCommand(method, params)
    }, read, () => documents.get(tabId) === document)
  }
  let showAutomationPointer = (tabId: string, point?: { x: number; y: number }) => {
    if (humanInput.getStore()) return
    let live = tabs.get(tabId), { pane } = paneById(model, tabId), safety = configuration?.automation.safety ?? DEFAULT_AUTOMATION.safety
    if (automationProfileLimits(safety, pane.profileId).simulateMouseMovement === false) return
    automationPointerTabs.add(tabId)
    if (!live || live.contents.isDestroyed() || live.contents.isCrashed()) return
    let document = documents.get(tabId), debuggerApi = live.contents.debugger
    // Showing activity must not wait for page loading or delay navigation commands.
    void (async () => {
      if (!debuggerApi.isAttached()) debuggerApi.attach('1.3')
      await virtualMouse.show(tabId, (method, params) => debuggerApi.sendCommand(method, params), () => {
        if (live.contents.isDestroyed() || documents.get(tabId) !== document) throw new Error('Document changed')
      }, point)
    })().catch(() => undefined)
  }
  let inputScaleOf = (tabId: string, live: LiveTab) => live.deviceScale ?? (lockedViewport(tabId) ? paneById(model, tabId).pane.zoom || 1 : 1)
  // Vim motions on a page hover what their cursor is on.
  let hoverPage = (tabId: string, point: { x: number; y: number }) => {
    let live = tabs.get(tabId)
    if (!live || live.contents.isDestroyed() || !live.contents.debugger.isAttached()) return
    let scale = inputScaleOf(tabId, live)
    void live.contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x * scale, y: point.y * scale, button: 'none' }).catch(() => undefined)
  }
  let cdp = async (tabId: string, method: string, params: Record<string, unknown> = {}, sessionId?: string, readOnly = false, automatedMouse = false, scrolling?: unknown) => {
    assertAccountCDP(model, tabId, method)
    let scaleInput = automatedMouse
    automatedMouse = automatedMouse && !humanInput.getStore()
    let live = await ensureLiveTab(tabId)
    if (method === 'Page.captureScreenshot' || method === 'Page.startScreencast') assertFrameCapture(live.contents)
    if (!readOnly && !['Page.captureScreenshot', 'Page.getLayoutMetrics'].includes(method)) checkControl('cdp', { tab: tabId })
    if (!readOnly && (method === 'Runtime.evaluate' || method.startsWith('Input.') || method === 'Page.addScriptToEvaluateOnNewDocument')) scriptTouchedTabs.add(tabId)
    let debuggerApi = live.contents.debugger
    if (!debuggerApi.isAttached()) debuggerApi.attach('1.3')
    let inputScale = inputScaleOf(tabId, live)
    let sendInput = (method: string, values: Record<string, unknown>) => debuggerApi.sendCommand(method, method === 'Input.dispatchMouseEvent' ? { ...values, x: Number(values.x) * inputScale, y: Number(values.y) * inputScale } : values, sessionId)
    if (automatedMouse && method === 'Input.dispatchMouseEvent' && (params.type === 'mousePressed' || params.type === 'mouseMoved' && !params.buttons && (!params.button || params.button === 'none'))) {
      let { pane } = paneById(model, tabId), safety = configuration?.automation.safety ?? DEFAULT_AUTOMATION.safety
      if (automationProfileLimits(safety, pane.profileId).simulateMouseMovement !== false) {
        automationPointerTabs.add(tabId)
        let document = documents.get(tabId)
        await virtualMouse.move(tabId, params, sendInput, () => {
          if (live.contents.isDestroyed() || documents.get(tabId) !== document) throw new Error('Document changed')
          checkControl('cdp', { tab: tabId })
          automationSafety?.assertAvailable(pane.profileId, pane.id, live.contents.getURL(), { paneId: pane.id, ...agentInfo(pane) })
        })
        if (params.type === 'mousePressed') await virtualMouse.click(tabId, sendInput)
      }
    }
    if (automatedMouse && method === 'Input.dispatchMouseEvent' && params.type === 'mouseWheel') {
      showAutomationPointer(tabId, { x: Number(params.x), y: Number(params.y) })
      let document = documents.get(tabId)
      let settings = parseScrolling(scrolling, configuration?.scrolling ?? DEFAULT_SCROLLING)
      return smoothAgentScroll((method, params) => {
        if (live.contents.isDestroyed() || documents.get(tabId) !== document) throw new Error('Document changed')
        checkControl('cdp', { tab: tabId })
        if (process.platform === 'linux' && !sessionId && !live.parent.isVisible() && method === 'Input.dispatchMouseEvent' && !params.modifiers) {
          // Hidden Linux widgets delay CDP wheel acknowledgements. Native input
          // retains the shared curve. Capture also wakes the hidden compositor.
          live.contents.sendInputEvent({ type: 'mouseWheel', x: Math.round(Number(params.x)), y: Math.round(Number(params.y)), deltaX: -Number(params.deltaX), deltaY: -Number(params.deltaY), hasPreciseScrollingDeltas: true, canScroll: true })
          return capturePageFrame(live.contents).then(() => ({}))
        }
        return debuggerApi.sendCommand(method, params, sessionId)
      }, params, settings, inputScale, { signal: pluginCommand.getStore()?.signal, wheelScale: live.contents.getZoomFactor() })
    }
    let navigationActor = automatedMouse && method === 'Page.navigate' && !sessionId ? trackAutomatedNavigation(tabId) : undefined
    let result
    let send = () => scaleInput && method === 'Input.dispatchMouseEvent' ? sendInput(method, params) : debuggerApi.sendCommand(method, params, sessionId)
    try {
      result = process.platform === 'darwin' && /^(Input\.|Runtime\.(evaluate|callFunctionOn))/.test(method)
        ? await filePickers.input(tabId, params => debuggerApi.sendCommand('Page.setInterceptFileChooserDialog', params, sessionId), send, sessionId)
        : await send()
    } catch (error) { if (navigationActor && automatedNavigations.get(tabId) === navigationActor) automatedNavigations.delete(tabId); throw error }
    if (navigationActor && result.errorText && automatedNavigations.get(tabId) === navigationActor) automatedNavigations.delete(tabId)
    if (automatedMouse && method === 'Input.dispatchMouseEvent' && params.type === 'mouseReleased') {
      let { pane } = paneById(model, tabId)
      automationSafety?.after(pane.profileId, pane.id, live.contents.getURL(), { paneId: pane.id, ...agentInfo(pane) })
    }
    if (method === 'Page.setInterceptFileChooserDialog') filePickers.interception(tabId, params, sessionId)
    return result
  }
  let applyLockedViewportMetrics = async (contents: Electron.WebContents, size: { width: number; height: number }, scale: number) => {
    if (!contents.debugger.isAttached()) contents.debugger.attach('1.3')
    await contents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 0, mobile: false, scale, dontSetVisibleSize: true })
  }
  let applyDeviceMetrics = async (contents: Electron.WebContents, persona: DevicePersona, scale = 1) => {
    let debuggerApi = contents.debugger
    if (!debuggerApi.isAttached()) debuggerApi.attach('1.3')
    let viewport = deviceViewport(persona)
    // The native view owns its visible size; CDP only controls the emulated viewport.
    await debuggerApi.sendCommand('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: persona.deviceScaleFactor, mobile: true, screenWidth: viewport.width, screenHeight: viewport.height, screenOrientation: { angle: viewport.angle, type: viewport.type }, scale, dontSetVisibleSize: true })
  }
  let applyDevicePersona = async (contents: Electron.WebContents, persona: DevicePersona, scale = 1) => {
    let debuggerApi = contents.debugger
    if (!debuggerApi.isAttached()) debuggerApi.attach('1.3')
    let pane = [...tabs].find(([, live]) => live.contents === contents)?.[0]
    let connection = pane ? paneConnectionId(paneById(model, pane).pane) : undefined
    let seal = Object.values(model.accountSeals ?? {}).find(seal => seal.identity.connectionId === connection)
    let chromeVersion = seal?.chromeVersion ?? process.versions.chrome
    let metadata = seal?.userAgentMetadata ?? deviceUserAgentMetadata(persona, chromeVersion)
    let deviceMemoryScript = persona.platform === 'android'
      ? "Object.defineProperty(Navigator.prototype, 'deviceMemory', { configurable: true, get: () => 8 })"
      : "delete Navigator.prototype.deviceMemory"
    await Promise.all([
      debuggerApi.sendCommand('Emulation.setUserAgentOverride', { userAgent: seal?.userAgent ?? deviceUserAgent(persona, chromeVersion), acceptLanguage: seal?.locale ?? persona.locale, platform: seal?.platform ?? (persona.platform === 'android' ? 'Linux armv81' : 'iPhone'), ...(metadata ? { userAgentMetadata: metadata } : {}) }),
      debuggerApi.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: deviceMemoryScript }),
      debuggerApi.sendCommand('Emulation.setSafeAreaInsetsOverride', { insets: deviceSafeAreaInsets(persona) }),
      debuggerApi.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: deviceSafeAreaScript(persona), worldName: 'bmux:device-safe-areas', runImmediately: true }),
      applyDeviceMetrics(contents, persona, scale),
      debuggerApi.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }),
      debuggerApi.sendCommand('Emulation.setLocaleOverride', { locale: persona.locale }),
      debuggerApi.sendCommand('Emulation.setTimezoneOverride', { timezoneId: persona.timezone }),
      persona.geolocation ? debuggerApi.sendCommand('Emulation.setGeolocationOverride', persona.geolocation) : debuggerApi.sendCommand('Emulation.clearGeolocationOverride'),
      debuggerApi.sendCommand('Emulation.setHardwareConcurrencyOverride', { hardwareConcurrency: persona.platform === 'android' ? 8 : 6 }),
    ])
  }
  let keyboardScrollTab = async (tabId: string, action: string) => {
    let live = tabs.get(tabId)
    if (!live || live.contents.isDestroyed()) return
    let debuggerApi = live.contents.debugger
    if (!debuggerApi.isAttached()) debuggerApi.attach('1.3')
    let { frameTree } = await debuggerApi.sendCommand('Page.getFrameTree')
    let { executionContextId } = await debuggerApi.sendCommand('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'bmux:keyboard-scroll' })
    await debuggerApi.sendCommand('Runtime.evaluate', { expression: `(${keyboardScroll.toString()})(${JSON.stringify(action)}, ${JSON.stringify(configuration?.scrolling ?? DEFAULT_SCROLLING)})`, contextId: executionContextId, awaitPromise: true })
  }
  let scrollControllers = new Map<string, AbortController>()
  let scrollTab = async (tabId: string, action: string) => {
    let live = tabs.get(tabId)
    if (!live || live.contents.isDestroyed()) return
    scrollControllers.get(tabId)?.abort()
    let controller = new AbortController(), document = documents.get(tabId)
    scrollControllers.set(tabId, controller)
    let debuggerApi = live.contents.debugger
    let send = async (method: string, params: Record<string, unknown>) => {
      controller.signal.throwIfAborted()
      if (live.contents.isDestroyed() || documents.get(tabId) !== document) throw new Error('Document changed')
      if (!debuggerApi.isAttached()) debuggerApi.attach('1.3')
      return debuggerApi.sendCommand(method, params)
    }
    try {
      let metrics = await send('Runtime.evaluate', { expression: '({width:innerWidth,height:innerHeight,y:scrollY,heightFull:document.scrollingElement?.scrollHeight ?? innerHeight})', returnByValue: true })
      let { width, height, y, heightFull } = metrics.result.value
      await smoothAgentScroll(send, agentScrollParams(action, width, height, y, heightFull), configuration?.scrolling ?? DEFAULT_SCROLLING, live.deviceScale ?? (lockedViewport(tabId) ? paneById(model, tabId).pane.zoom || 1 : 1), { signal: controller.signal, wheelScale: live.contents.getZoomFactor() })
    } catch (error) { if (!controller.signal.aborted) throw error }
    finally { if (scrollControllers.get(tabId) === controller) scrollControllers.delete(tabId) }
  }
  let activateClickMode = (clientId = focusedClientId, linkTab?: string) => {
    if (!clientId || overlays.has(clientId)) return Promise.resolve(false)
    let client = model.clients.find(client => client.id === clientId), owner = clients.get(clientId)
    let pane = client?.paneId ? paneById(model, client.paneId).pane : undefined
    let live = pane?.id ? tabs.get(pane.id) : undefined
    if (!client || !owner || client.id !== focusedClientId || !owner.window.isFocused() || !pane || !live || live.parent !== owner.window || linkTab && linkTab !== pane.id) return Promise.resolve(false)
    prefixUntil = 0; pendingSequence = undefined; pendingModifierShortcut = undefined; pendingFollowUp = undefined
    return clickMode.activate(client.id, pane.id, live.contents, configuration?.clickMode ?? DEFAULT_CLICK_MODE, !!linkTab)
  }
  let clearFind = (tabId: string) => {
    let contents = tabs.get(tabId)?.contents
    if (contents && !contents.isDestroyed()) contents.stopFindInPage('clearSelection')
    delete findResults[tabId]
  }
  // Starts Vim motions on the current match. Returns undefined when Find can stay as it is, and false when it has to search again.
  let startVimAtMatch = async (tabId: string, text: string) => {
    let contents = tabs.get(tabId)?.contents
    if (!contents || !configuration?.labs.pageMotions || agentInputLocked(tabId)) return undefined
    let current = () => findResults[tabId]?.text === text ? findResults[tabId] : undefined
    for (let tries = 0; tries < 40 && !current()?.activeMatchOrdinal && !current()?.finalUpdate; tries++) await sleep(25)
    if (contents.isDestroyed()) return undefined
    let start = (found: { matched?: boolean; selected?: boolean }) => `!window.dispatchEvent(new CustomEvent('bmux:vim-search', { detail: ${JSON.stringify({ text, key: vimFind?.tabId === tabId ? vimFind.key : undefined, ...found })}, cancelable: true }))`
    // Only a frame where Vim asked for the search takes it without a selection.
    let finish = async (matched: boolean) => (await pageTools?.frameContexts(tabId, start({ matched })).catch(() => []) ?? []).some(({ value }) => value === true)
    if (!current()?.activeMatchOrdinal) return await finish(false) || undefined
    contents.stopFindInPage('keepSelection')
    let plain = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
    // The match is selected a moment later, in the frame that has it. Find also matches accents and quotes loosely.
    for (let tries = 0; tries < 20; tries++) {
      let frames = await pageTools?.frameContexts(tabId, `getSelection()?.toString() ?? ''`).catch(() => []) ?? []
      let frame = frames.find(({ value }) => plain(value) === plain(text)) ?? (tries > 4 ? frames.find(({ value }) => plain(value)) : undefined)
      if (frame) return await frame.evaluate(start({ selected: true })).catch(() => false) === true
      // A match in hidden text reads as empty.
      if (tries === 4 && await finish(true)) return true
      await sleep(25)
    }
    return false
  }
  let isFindRepeat = (action: string) => action === 'find-next' || action === 'find-previous'
  let dispatchShortcut = (action: string, binding?: Exclude<Shortcut, string>, key?: string) => {
    let client = model.clients.find(client => client.id === focusedClientId)
    if (!client || automatedContents.has(webContents.getFocusedWebContents()?.id ?? -1)) return
    if (model.sessions.find(session => session.id === client.sessionId)?.remote && remoteWorkspaceShortcut(action)) return
    if (client.readOnly && !readOnlyAction(action)) return
    let focused = clients.get(client.id)!
    let followUp = binding?.followUp && { clientId: client.id, bindings: binding.followUp, expires: Date.now() + (binding.timeoutMs ?? configuration?.keyboard.prefixTimeoutMs ?? DEFAULT_KEYBOARD.prefixTimeoutMs) }
    if (followUp) pendingFollowUp = followUp
    let onError = (error: unknown) => {
      if (followUp && pendingFollowUp === followUp) pendingFollowUp = undefined
      reportError(error)
    }
    let invoke = (command: Command) => { void execute(command, client.id).catch(onError) }
    let pane = client.paneId ? paneById(model, client.paneId).pane : undefined
    let tab = pane?.id
    let control = (name: string) => {
      if (name === 'find') vimFind = undefined
      pointerTarget = undefined
      let frame = pane && !client.zoomedPaneId ? focused.floats.get(pane.id) : undefined
      let chrome = frame && ['address', 'find'].includes(name) ? frame : focused.chrome
      if (frame && chrome !== frame) frame.webContents.send('focus-control', 'dismiss')
      chrome.webContents.focus()
      chrome.webContents.send('focus-control', name)
    }
    if (action === 'prefix') { prefixUntil = Date.now() + (configuration?.keyboard.prefixTimeoutMs ?? 1600); return }
    if (action === 'vim-editor') { if (tab && !overlays.has(client.id)) void pageTools?.frameContexts(tab, `window.dispatchEvent(new Event('bmux:vim-editor'))`).catch(onError); return }
    if (action === 'click-mode') { void activateClickMode().catch(onError); return }
    if (action === 'sessions' && key && matchesBinding(key, { key: 'w', meta: true, control: true, alt: true, shift: true })) { control('session-search'); return }
    if (isFindRepeat(action) && tab) {
      let result = findResults[tab]
      if (result?.clientId === client.id) invoke({ method: 'find', args: { tab, text: result.text, next: true, forward: action === 'find-next' } })
      return
    }
    if ((action === 'toggle-dark' || action === 'toggle-adblock') && tab) { invoke({ method: 'browser.set', args: { tab, setting: action === 'toggle-dark' ? 'darkMode' : 'adblock', value: 'toggle', ...(action === 'toggle-dark' ? { scope: 'profile' } : {}) } }); return }
    if (action.startsWith('plugin:')) { try { plugins?.run(action.slice(7), { clientId: client.id }, {}, true) } catch (error) { onError(error) }; return }
    let session = model.sessions.find(session => session.id === client.sessionId)!
    let window = session.windows.find(window => window.id === client.windowId)!
    if (action === 'close-pane' || (action === 'close-pane-or-window' && pane && window.floating?.some(item => item.paneId === pane.id))) {
      if (window.locked && window.panes.length === 1) return
      invoke({ method: pane ? 'kill-pane' : 'kill-window', args: { pane: pane?.id, window: client.windowId, confirm: true } }); return
    }
    if (action === 'close-window' || action === 'close-pane-or-window') {
      let behavior = windowCloseBehavior(session, window)
      if (behavior === 'locked') return
      if (behavior === 'close-window') { invoke({ method: 'kill-window', args: { window: window.id, confirm: true } }); return }
    }
    if (['plugins', 'address', 'command', 'find', 'help', 'sessions', 'bookmark', 'bookmarks', 'history', 'activity', 'downloads', 'extensions', 'profiles', 'settings', 'rename-window', 'rename-session', 'move-window', 'select-window', 'close-pane', 'close-window', 'close-pane-or-window'].includes(action)) { control(action === 'close-pane-or-window' ? 'close-window' : action); return }
    if (action === 'new-client') { void createClient(client.sessionId).catch(onError); return }
    if (action === 'new-private-session') { invoke({ method: 'new-session', args: { client: client.id, private: true } }); return }
    if (['reload', 'hard-reload', 'stop', 'back', 'forward'].includes(action) && tab) { invoke({ method: action, args: { tab } }); return }
    if (action.startsWith('scroll-') && tab) { void keyboardScrollTab(tab, action).catch(onError); return }
    if (action.startsWith('zoom-') && tab) {
      let current = tabById(model, tab).tab.zoom
      invoke({ method: 'zoom', args: { tab, factor: action === 'zoom-reset' ? 1 : current + (action === 'zoom-in' ? .1 : -.1) } }); return
    }
    let windowNumber = action.match(/^select-window-([1-9])$/)?.[1]
    let remoteView = tab ? remotePages.get(tab)?.view : undefined
    if (remoteView && !session.remote && windowNumber) {
      let target = remoteView.panes[Number(windowNumber) - 1]
      if (target) invoke({ method: 'remote.action', args: { pane: tab, action: 'switch', target: target.id } })
      return
    }
    let line = action === 'split-right' ? 'split-window -h' : action === 'split-down' ? 'split-window -v' : windowNumber ? `select-window -t ${windowNumber}` : action
    try {
      let command = parseCommandLine(line, state(client.id))
      if (command.method === 'select-pane-direction' || command.method === 'cycle-pane') command.args = { ...command.args, movePointer: true }
      invoke(command)
    } catch (error) { onError(error) }
  }
  // Page motions ask for the text of / and ? here.
  let openFind = (tabId: string, key: string) => {
    let client = model.clients.find(client => client.id === focusedClientId), live = tabs.get(tabId)
    if (!client || client.paneId !== tabId || client.readOnly || overlays.has(client.id) || !live || automatedContents.has(live.contents.id) || !clients.get(client.id)?.window.isFocused()) return false
    dispatchShortcut('find')
    vimFind = { tabId, key, turn: 0 }
    return true
  }
  let dispatchBinding = (binding: Shortcut, key?: string) => dispatchShortcut(shortcutAction(binding), typeof binding === 'string' ? undefined : binding, key)
  let closeFocusedWindow = () => {
    let focused = [...clients.values()].find(client => client.window.isFocused()) ?? (focusedClientId ? clients.get(focusedClientId) : undefined)
    focused?.window.close()
  }
  let refreshMenu = () => {
    let keyboard = configuration?.keyboard ?? DEFAULT_KEYBOARD
    let remote = model.sessions.some(session => session.id === model.clients.find(client => client.id === focusedClientId)?.sessionId && session.remote)
    let items = Object.entries(keyboard.shortcuts).filter(([key, binding]) => key !== 'Escape' && !isModifierKeyBinding(key) && shortcutAction(binding) !== 'vim-editor').map(([key, binding]) => ({ label: shortcutAction(binding), enabled: !remote || !remoteWorkspaceShortcut(shortcutAction(binding)), accelerator: shortcutWhen(binding) === 'always' && !['Tab', 'Shift+Tab'].includes(key) ? key : undefined, click: () => dispatchBinding(binding, key) }))
    let nativeWindowItems = process.platform === 'darwin' ? [{ id: 'close-system-window', label: 'Close System Window', click: closeFocusedWindow }, { type: 'separator' as const }] : []
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'bmux', submenu: [{ role: 'about' }, { id: 'check-for-updates', label: 'Check for Updates...', visible: false }, { id: 'automatic-updates', label: 'Automatically Check for Updates', type: 'checkbox', visible: false }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] },
      { label: 'Browser', submenu: [...nativeWindowItems, { label: 'Command prefix', accelerator: keyboard.prefix, click: () => dispatchShortcut('prefix') }, ...items] },
      // Only unconditional accelerators take precedence over native menu defaults.
      { role: 'editMenu' },
      { role: 'windowMenu' },
    ]))
  }
  let refreshSettings = () => {
    pendingSequence = undefined
    pendingFollowUp = undefined
    doubleTap.reset(); clickMode.cancel()
    filters?.refresh()
    pageTools?.reload()
    plugins?.reload()
    refreshMenu()
    settingsChanged()
    if (configuration) {
      for (let [paneId, actor] of activeAgents) { refreshAgentInputLock(paneId); scheduleUnlock(paneId, actor.lastUsed) }
      for (let [paneId, live] of tabs) {
        applySound(paneId, live)
        live.inputLock?.refreshFeedback()
        if (!automationPointerTabs.has(paneId) || live.contents.isDestroyed() || live.contents.isCrashed()) continue
        try {
          let debuggerApi = live.contents.debugger
          if (!debuggerApi.isAttached()) debuggerApi.attach('1.3')
          void virtualMouse.configure(paneId, (method, params) => debuggerApi.sendCommand(method, params)).catch(() => undefined)
        } catch { /* A closing page will use the settings when it is recreated. */ }
      }
    }
    if (configuration && configuration.accessibility !== accessibilityPreference) {
      accessibilityPreference = configuration.accessibility
      app.setAccessibilitySupportEnabled(accessibilityPreference)
    }
    schedulePageLimit()
    publish()
  }
  let matchesContext = (binding: Shortcut, contents: WebContents, input?: Electron.Input) => {
    let client = model.clients.find(client => client.id === focusedClientId)
    let owner = client ? clients.get(client.id) : undefined
    let pane = client?.paneId ? paneById(model, client.paneId).pane : undefined
    let live = pane?.id ? tabs.get(pane.id) : undefined
    if (isFindRepeat(shortcutAction(binding)) && (!pane || findResults[pane.id]?.clientId !== client?.id)) return false
    let inputLocked = live?.inputLock?.contents === contents
    let paneFocused = !!owner?.window.isFocused() && contents.isFocused() && (live?.contents === contents || inputLocked) && live?.parent === owner.window && !overlays.has(client!.id)
    return shortcutMatchesContext(binding, paneFocused, inputLocked || paneFocused && input && !pageMotionsKeep(input) && pageTools?.moving(pane!.id!) ? false : paneFocused ? pageTools?.editing(pane!.id!) : undefined)
  }
  let syncPageSelection = (contents: WebContents, restoringFocus = false) => {
    if (automatedContents.has(contents.id)) return
    let entry = [...tabs].find(([, live]) => live.contents === contents || live.inputLock?.contents === contents)
    if (!entry || remotePages.get(entry[0])?.attach) return
    let [paneId, live] = entry
    if (!live.parent.isFocused()) return
    let client = model.clients.find(client => clients.get(client.id)?.window === live.parent && visiblePaneIds(client).includes(paneId))
    if (!client) return
    let owner = clients.get(client.id)!
    // Chromium can restore a sibling's focus before the requested view attaches.
    if (restoringFocus && client.paneId !== paneId && (live.initialHistory || owner.pendingPageFocus === client.paneId)) {
      let selected = client.paneId ? tabs.get(client.paneId) : undefined
      if (selected?.parent === live.parent) selected.contents.focus()
      return
    }
    focusedClientId = client.id
    owner.pageFocused = true
    if (client.paneId === paneId) return
    client.paneId = paneId
    pointerTarget = undefined
    raisePane(paneById(model, paneId).window, paneId)
    save(); void scheduleVisuals()
  }
  let installKeys = (contents: WebContents) => {
    contents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown') syncPageSelection(contents)
      if (!focusedClientId) return
      if (automatedContents.has(contents.id)) { contents.setIgnoreMenuShortcuts(true); return }
      contents.setIgnoreMenuShortcuts(false)
      let focused = clients.get(focusedClientId)
      if (!focused || (focused.chrome.webContents !== contents && ![...focused.floats.values()].some(frame => frame.webContents === contents) && ![...tabs.values()].some(tab => (tab.contents === contents || tab.inputLock?.contents === contents) && tab.parent === focused.window))) return
      if (dialogPrompts.has(focusedClientId)) { pendingFollowUp = undefined; contents.setIgnoreMenuShortcuts(true); return }
      if (clickMode.handle(focusedClientId, input)) { event.preventDefault(); return }
      let clickSettings = configuration?.clickMode ?? DEFAULT_CLICK_MODE
      let selected = model.clients.find(client => client.id === focusedClientId)?.paneId
      let selectedContents = selected ? tabs.get(paneById(model, selected).pane.id)?.contents : undefined
      if (doubleTap.update(input, clickSettings.enabled && selectedContents === contents ? clickSettings.doubleTapModifier : null)) { event.preventDefault(); void activateClickMode().catch(reportError); return }
      if (pendingModifierShortcut && (pendingModifierShortcut.clientId !== focusedClientId || pendingModifierShortcut.contentsId !== contents.id)) pendingModifierShortcut = undefined
      let keyboard = configuration?.keyboard ?? DEFAULT_KEYBOARD
      let client = model.clients.find(client => client.id === focusedClientId)!
      let ordinaryKeyDown = input.type === 'keyDown' && !['Shift', 'Control', 'Meta', 'Alt', 'CapsLock'].includes(input.key)
      if (client.keyTable && ordinaryKeyDown) {
        pendingFollowUp = undefined
        let table = client.keyTable
        client.keyTable = undefined
        let action = table === 'prefix' ? prefixAction(keyboard.prefixBindings, input) : prefixAction(keyboard.keyTables?.[table] ?? {}, input)
        event.preventDefault()
        if (action) dispatchShortcut(action)
        return
      }
      if (pendingFollowUp && ordinaryKeyDown) {
        let pending = pendingFollowUp
        pendingFollowUp = undefined
        if (pending.clientId === client.id && Date.now() < pending.expires) {
          let match = Object.entries(pending.bindings).find(([key]) => matchesBinding(key, input))
          if (match) { event.preventDefault(); dispatchShortcut(match[1]); return }
        }
      }
      if (client.readOnly && contents !== focused.chrome.webContents && ![...focused.floats.values()].some(frame => frame.webContents === contents)) {
        // Preserve only the prefix and switching/detach bindings on page content.
        event.preventDefault(); contents.setIgnoreMenuShortcuts(true)
        if (input.type !== 'keyDown') return
        if (matchesBinding(keyboard.prefix, input)) { dispatchShortcut('prefix'); return }
        if (Date.now() < prefixUntil) {
          prefixUntil = 0
          let action = prefixAction(keyboard.prefixBindings, input)
          if (action && readOnlyAction(action)) dispatchShortcut(action)
          return
        }
        let entry = Object.entries(keyboard.shortcuts).find(([key]) => matchesBinding(key, input))
        if (entry && readOnlyAction(shortcutAction(entry[1]))) dispatchBinding(entry[1])
        return
      }
      // Native Tab traversal remains available in dialogs and command prompts.
      if (input.key === 'Tab' && contents === focused.chrome.webContents && overlays.has(focusedClientId)) return
      let modifierKey = ['ShiftLeft', 'ShiftRight'].includes(input.code)
      if (modifierKey && input.type === 'keyDown') {
        let entry = Object.entries(keyboard.shortcuts).find(([key]) => isModifierKeyBinding(key) && matchesBinding(key, input))
        pendingModifierShortcut = entry && matchesContext(entry[1], contents) ? { binding: entry[1], clientId: focusedClientId, code: input.code, contentsId: contents.id } : undefined
        return
      }
      if (modifierKey && input.type === 'keyUp') {
        let binding = pendingModifierShortcut?.code === input.code ? pendingModifierShortcut.binding : undefined
        pendingModifierShortcut = undefined
        if (binding && matchesContext(binding, contents)) dispatchBinding(binding)
        return
      }
      if (pendingModifierShortcut && input.type === 'keyDown') pendingModifierShortcut = undefined
      if (!ordinaryKeyDown) return
      // The page can regain focus while a renderer control remains open. Let the
      // website receive Escape, but also give the renderer a chance to dismiss it.
      if (input.key === 'Escape' && contents !== focused.chrome.webContents) {
        focused.chrome.webContents.send('focus-control', 'dismiss')
        if (selected && contents === selectedContents) focused.floats.get(selected)?.webContents.send('focus-control', 'dismiss')
      }
      if (matchesBinding(keyboard.prefix, input)) { event.preventDefault(); dispatchShortcut('prefix'); return }
      if (Date.now() < prefixUntil) {
        prefixUntil = 0
        let action = prefixAction(keyboard.prefixBindings, input)
        if (action) dispatchShortcut(action)
        event.preventDefault(); return
      }
      let sequenceKey = !input.meta && !input.control && !input.alt && !input.shift && /^[a-z]$/i.test(input.key) ? input.key.toLowerCase() : ''
      if (pendingSequence) {
        let pending = pendingSequence
        pendingSequence = undefined
        if (pending.clientId === focusedClientId && pending.contentsId === contents.id && pending.expires > Date.now()) {
          let binding = keyboard.sequences[pending.key + sequenceKey]
          if (binding && matchesContext(binding, contents)) { event.preventDefault(); dispatchShortcut(shortcutAction(binding)); return }
        }
      }
      if (sequenceKey && Object.entries(keyboard.sequences).some(([key, binding]) => key.startsWith(sequenceKey) && matchesContext(binding, contents))) {
        pendingSequence = { key: sequenceKey, clientId: focusedClientId, contentsId: contents.id, expires: Date.now() + keyboard.prefixTimeoutMs }
        event.preventDefault(); return
      }
      let entry = Object.entries(keyboard.shortcuts).find(([key]) => matchesBinding(key, input))
      if (!entry || shortcutAction(entry[1]) === 'vim-editor' || !matchesContext(entry[1], contents, input) || (shortcutAction(entry[1]) === 'stop' && contents === focused.chrome.webContents)) return
      if (input.isComposing && isFindRepeat(shortcutAction(entry[1]))) return
      // Like Vim splits inside tmux: Ctrl+H/J/K/L crosses page sections before panes.
      let direction = input.control && !input.meta && !input.alt && !input.shift && /^pane-(left|down|up|right)$/.test(shortcutAction(entry[1])) ? ({ h: 'left', j: 'down', k: 'up', l: 'right' } as Record<string, string>)[input.key.toLowerCase()] : undefined
      if (direction && selected && contents === selectedContents && pageTools?.sections(paneById(model, selected).pane.id!).includes(direction)) { contents.setIgnoreMenuShortcuts(true); return }
      // Escape must also reach websites so they can dismiss dialogs and overlays.
      if (input.key !== 'Escape' || shortcutAction(entry[1]) !== 'stop') event.preventDefault()
      dispatchBinding(entry[1], entry[0])
    })
    contents.on('before-mouse-event', (event, mouse) => {
      if (mouse.type === 'mouseDown') syncPageSelection(contents)
      if (!automatedContents.has(contents.id)) {
        let owner = [...clients].find(([, live]) => [...tabs.values()].some(tab => tab.contents === contents && tab.parent === live.window))
        if (owner && model.clients.find(client => client.id === owner[0])?.readOnly) { event.preventDefault(); return }
      }
      if (mouse.type === 'mouseDown' || mouse.type === 'mouseWheel') {
        let client = [...clients].find(([, live]) => live.window.isFocused() && (live.chrome.webContents === contents || [...live.floats.values()].some(frame => frame.webContents === contents) || [...tabs.values()].some(tab => tab.contents === contents && tab.parent === live.window)))
        if (client) clickMode.cancelClient(client[0])
      }
      if (!automatedContents.has(contents.id) && mouse.type === 'mouseDown') pointerTarget = undefined
      // Electron emits back/forward here, although its input types only list three buttons.
      let button = String(mouse.button)
      if (!['back', 'forward'].includes(button) || automatedContents.has(contents.id)) return
      let entry = [...clients].find(([, client]) => client.window.isFocused() && (client.chrome.webContents === contents || [...tabs.values()].some(tab => tab.contents === contents && tab.parent === client.window)))
      if (!entry) return
      let [clientId, owner] = entry
      let tabId = [...tabs].find(([, tab]) => tab.contents === contents)?.[0]
      if (!tabId) {
        let client = model.clients.find(client => clients.get(client.id) === owner)
        tabId = client?.paneId ? paneById(model, client.paneId).pane.id : undefined
      }
      if (!tabId) return
      event.preventDefault()
      if (mouse.type === 'mouseUp') void execute({ method: button, args: { tab: tabId } }, clientId).catch(reportError)
    })
  }
  let reportError = (error: unknown) => { console.error(`bmux: ${errorText(error)}`) }
  let remotePages = new Map<string, RemotePage>()
  let remoteWorkspaces = new Map<string, { page: RemotePage; metadata: WebContentsView; sessionId?: string; profileId: string; visited: string[]; blocked: Set<string>; previewAt: number; fetching: boolean }>()
  let createLiveRemoteTab = (tabId: string, remote: RemotePage) => {
    let { pane } = tabById(model, tabId)
    let view = new WebContentsView({ webPreferences: { ...remoteWebPreferences, preload: path.join(import.meta.dirname, '../preload/remote-client.cjs') } })
    let contents = view.webContents, parent = parkHost(pane.profileId)
    parent.contentView.addChildView(view)
    view.setBounds({ x: 0, y: 0, width: 1280, height: 800 })
    let live: LiveTab = { view, contents, parent, disposed: false, ready: Promise.resolve() }
    tabs.set(tabId, live)
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', event => event.preventDefault())
    contents.on('will-redirect', event => event.preventDefault())
    contents.on('focus', () => {
      let owner = [...clients].find(([, client]) => client.window === live.parent)
      if (owner) {
        owner[1].pageFocused = true
        let client = model.clients.find(client => client.id === owner[0])
        if (client && client.paneId !== tabId) void execute({ method: 'select-pane', args: { client: client.id, pane: tabId, focus: false } }, client.id).catch(reportError)
      }
    })
    installKeys(contents)
    remote.attach!(contents, async () => { let source = tabById(model, tabId).session.remote; if (source) disconnectRemoteWorkspace(source.clientId); else await execute({ method: 'kill-pane', args: { pane: tabId } }) }, update => {
      if (live.disposed || !remote.view) return
      let source = tabById(model, tabId).session.remote
      let workspace = source && remoteWorkspaces.get(source.clientId)
      // The workspace channel owns control state; media channels can arrive later.
      remote.view = workspace ? { ...remote.view, error: update.error } : { ...remote.view, ...update }
      if (workspace && /Both live|Stream permit|capacity reached/i.test(update.error ?? '')) { workspace.blocked.add(tabId); void scheduleVisuals() }
      let selected = update.panes.find(pane => pane.id === update.pane)
      pane.title = selected?.title || update.name
      publish()
    })
    live.ready = process.env.ELECTRON_RENDERER_URL
      ? contents.loadURL(new URL('remote-client.html', process.env.ELECTRON_RENDERER_URL).href)
      : contents.loadFile(path.join(import.meta.dirname, '../renderer/remote-client.html'))
    void live.ready.catch(error => { if (!live.disposed) { setNavigationError(tabId, errorText(error)); publish() } })
    return live
  }
  let createLiveTab = (tabId: string, load = true, popupOptions?: Electron.BrowserWindowConstructorOptions & { webContents?: WebContents }) => {
    let remote = remotePages.get(tabId)
    if (remote?.attach) return createLiveRemoteTab(tabId, remote)
    let { tab, pane, session } = tabById(model, tabId)
    let initialUrl = tab.url
    let initialLoadOptions = deferredLinkLoads.get(tabId)
    deferredLinkLoads.delete(tabId)
    let cachedIcon = faviconCache.get(pane.profileId, initialUrl, session.private ? session.id : undefined)
    if (cachedIcon) favicons[tabId] = cachedIcon
    let profile = resolve(model.profiles, pane.profileId, 'Profile')
    let view = new WebContentsView({ ...(popupOptions?.webContents ? { webContents: popupOptions.webContents } : {}), webPreferences: { spellcheck: true, ...popupOptions?.webPreferences, session: browserSession(paneConnectionId(pane), session.private ? session.id : undefined), nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: !profile.background, disableDialogs: false, safeDialogs: true } })
    let parent = parkHost(pane.profileId)
    parent.contentView.addChildView(view)
    view.setBounds({ x: 0, y: 0, width: 1280, height: 800, ...lockedViewport(tabId) })
    let contents = view.webContents
    let live: LiveTab = { view, contents, parent, disposed: false, ready: Promise.resolve(), muted: pane.muted }
    applySound(tabId, live, contents.getURL() || initialUrl)
    filePickers.watchPage(tabId, contents, () => !isLiveTabOpen(live) || live.parent.isDestroyed() ? { visible: false } : { windowId: live.parent.id, visible: live.parent.isVisible() && !live.parent.isMinimized() && view.getVisible() })
    let installSwipe = process.platform === 'darwin' ? createSwipeNavigation(contents, () => isLiveTabOpen(live) && !live.remoteFrame && !automatedContents.has(contents.id) && [...clients].some(([id, owner]) => owner.window === live.parent && owner.window.isFocused() && !overlays.has(id) && view.getVisible()), () => ({ window: live.parent, bounds: view.getBounds(), order: live.parent.contentView.children.indexOf(view) }), {
      available: () => !!backOpener(model, pane),
      navigate: () => {
        let clientId = [...clients].find(([, owner]) => owner.window === live.parent)?.[0]
        if (clientId) void execute({ method: 'back', args: { tab: tabId } }, clientId).catch(reportError).finally(() => installSwipe?.cancel())
      },
      snapshot: (width, height) => { let opener = backOpener(model, pane); return opener ? tabs.get(opener.pane.id)?.refreshSwipe?.snapshot(width, height) : undefined },
    }) : undefined
    live.refreshSwipe = installSwipe
    if (installSwipe) view.on('bounds-changed', installSwipe.cancel)
    contents.on('will-prevent-unload', event => {
      if (idleClosing.has(tabId)) { live.cancelClose?.(); return }
      if (live.unloadGuard?.handle(event)) return
      // Keep Chromium's request intact for site-initiated navigation, including
      // form submissions whose body is unavailable to replay from the UI.
      let owner = BaseWindow.getFocusedWindow() ?? (!live.parent.isDestroyed() && live.parent.isVisible() ? live.parent : undefined)
      // AppKit gives each button one key equivalent; sharing default and cancel
      // IDs makes Escape replace Enter rather than binding both keys.
      let options: Electron.MessageBoxOptions = { type: 'question', buttons: ['Stay', 'Leave'], defaultId: 1, cancelId: 0, message: 'Leave this site?', detail: 'Changes you made may not be saved.\n\nPress Esc to stay or Enter to leave.' }
      let choice = owner ? dialog.showMessageBoxSync(owner, options) : dialog.showMessageBoxSync(options)
      if (choice === 1) event.preventDefault()
      else live.cancelClose?.()
    })
    live.unloadGuard = createUnloadGuard(() => confirmUnload(tabId), () => { live.cancelClose?.(); live.cancelNavigation?.() })
    // Lazy pages may first load after client restoration or a later selection.
    let serializedRestore = recoveryTabs.delete(tabId)
    tabs.set(tabId, live)
    bookmarkPluginPages?.attach(tabId, contents)
    lastTabUse.set(tabId, Date.now())
    idleUnloaded.delete(tabId)
    let savedHistory = idleHistory.get(tabId)
    idleHistory.delete(tabId)
    // Electron only restores history into fresh WebContents. Restore a temporary
    // blank entry first, so page tools and device settings precede the website.
    let restoringHistory = !!savedHistory?.entries.some(entry => entry.url !== 'about:blank')
    let restoringDocument = restoringHistory && savedHistory!.entries[savedHistory!.index]?.url !== 'about:blank'
    if (restoringDocument) live.initialHistory = { index: savedHistory!.index, blankIndex: savedHistory!.entries.length, started: false, cancelled: false }
    let bootstrap = restoringHistory ? contents.navigationHistory.restore({ entries: restoringDocument ? [...savedHistory!.entries, { url: 'about:blank', title: '' }] : savedHistory!.entries, index: restoringDocument ? savedHistory!.entries.length : savedHistory!.index })
      : pane.device || managedConnection(pane) ? contents.loadURL('about:blank') : Promise.resolve()
    let startSecurity = trackSiteSecurity(contents, next => { if (!live.disposed) { security[tabId] = next; publish() } })
    faviconRevisions.set(tabId, 0)
    extensions.track(session.private ? `private:${session.id}:${paneConnectionId(pane)}` : paneConnectionId(pane), contents, parent)
    let bootstrapping = !popupOptions?.webContents
    live.ready = Promise.all([
      profileNetworkReady.get(session.private ? `private:${session.id}:${paneConnectionId(pane)}` : paneConnectionId(pane)),
      // Let Chromium open native pickers. CDP interception aborts the File System
      // Access API, whose requests have no input node to receive selected files.
      bootstrap.then(async () => {
        if (!isLiveTabOpen(live)) return
        if (pane.device) await applyDevicePersona(contents, pane.device)
        let seal = Object.values(model.accountSeals ?? {}).find(seal => seal.identity.connectionId === paneConnectionId(pane))
        if (seal) {
          if (!contents.debugger.isAttached()) contents.debugger.attach('1.3')
          await contents.debugger.sendCommand('Emulation.setUserAgentOverride', { userAgent: seal.userAgent, acceptLanguage: seal.locale, platform: seal.platform, ...(seal.userAgentMetadata ? { userAgentMetadata: seal.userAgentMetadata } : {}) })
        }
      }).then(() => { if (isLiveTabOpen(live)) return pageTools?.attach(tabId, pane.profileId, contents, !popupOptions?.webContents && !restoringHistory, motionPanes.delete(tabId)) }),
    ]).then(async () => { if (isLiveTabOpen(live)) { await installSwipe?.(); return startSecurity() } }).finally(() => { bootstrapping = false })
    void live.ready.catch(error => { if (!live.disposed) { setNavigationError(tabId, `Device identity failed: ${errorText(error)}`); publish(); void scheduleVisuals() } })
    let internalBootstrap = () => bootstrapping && initialUrl !== 'about:blank' && contents.getURL() === 'about:blank'
    let warningRecheck: ReturnType<typeof setTimeout> | undefined
    let queueWarningRecheck = () => {
      if (warningRecheck || live.disposed || pane.lastUsedBy !== 'human' || !automationSafety?.status().profiles.some(usage => usage.profileId === pane.profileId && usage.warning)) return
      warningRecheck = setTimeout(() => { warningRecheck = undefined; void recheckHumanWarning(pane, live).catch(() => undefined) }, 250)
      warningRecheck.unref()
    }
    contents.once('destroyed', () => clearTimeout(warningRecheck))
    contents.on('audio-state-changed', ({ audible }) => {
      if (live.disposed) return
      // Pages can play several videos, so follow the tab's sound and not each video's play and pause.
      audio[tabId] = { playing: !soundBlocked(tabId, contents.getURL()) && audible, muted: contents.isAudioMuted() }
      publish()
    })
    let lastCountedUrl = initialUrl, requestedHistoryUrl: string | undefined
    let route = (url: string) => { try { let parsed = new URL(url); return `${parsed.origin}${parsed.pathname}${parsed.search}` } catch { return url } }
    let manualTab = () => remotePerson(controls.get(session.id)?.owner) || [...clients].some(([clientId, owner]) => clientId === focusedClientId && owner.window.isFocused() && model.clients.find(client => client.id === clientId)?.paneId === pane.id && pane.id === tabId)
    if (interactiveOnly) {
      let restrictNavigation = (event: Electron.Event, url: string) => { if (url !== 'about:blank' && !/^https?:\/\//i.test(url)) event.preventDefault() }
      contents.on('will-navigate',restrictNavigation)
      contents.on('will-redirect',restrictNavigation)
    }
    contents.on('will-navigate', (event, url) => {
      if ((manualTab() && !tabAutomation.has(tabId)) || !automation || !matchingAutomationGroup(configuration?.automation ?? DEFAULT_AUTOMATION, pane.profileId, url)) return
      try { automation.authorize({ profileId: pane.profileId, tabId, url, token: tabAutomation.get(tabId), kind: 'navigation', record: false }) }
      catch { event.preventDefault() }
    })
    contents.on('did-navigate', (_event, url) => {
      applySound(tabId, live, url)
      publish()
      virtualMouse.clearVisibility(tabId)
      completeAutomatedNavigation(pane, url)
      lastCountedUrl = url
      if (!automation || !tabAutomation.has(tabId)) return
      try { automation.authorize({ profileId: pane.profileId, tabId, url, token: tabAutomation.get(tabId), kind: 'navigation' }) }
      catch { contents.stop() }
    })
    contents.on('did-navigate-in-page', (_event, url, mainFrame) => {
      if (!mainFrame) return
      completeAutomatedNavigation(pane, url)
      if (route(url) === route(lastCountedUrl)) return
      lastCountedUrl = url
      if (!automation || !tabAutomation.has(tabId)) return
      try { automation.authorize({ profileId: pane.profileId, tabId, url, token: tabAutomation.get(tabId), kind: 'navigation' }) }
      catch { contents.stop() }
    })
    contents.on('did-start-navigation', (_event, url, inPlace, mainFrame) => {
      if (!mainFrame || inPlace) return
      requestedHistoryUrl = url
      mediaInteractions.delete(contents)
      resetTabMedia(tabId)
      scriptTouchedTabs.delete(tabId)
      if (!session.private) navigationCrashMarker.mark(pane.id, tabId, url)
      live.pendingUrl = url
      filters?.reset(tabId)
      delete findResults[tabId]
      let cached = faviconCache.get(pane.profileId, url, session.private ? session.id : undefined)
      if (cached) favicons[tabId] = cached
      else delete favicons[tabId]
      faviconRevisions.set(tabId, (faviconRevisions.get(tabId) ?? 0) + 1)
      if (crashes[tabId]) { clearNavigationError(tabId); void scheduleVisuals() }
      publish(); remotePageNavigated(tabId)
    })
    contents.on('found-in-page', (_event, result) => {
      let current = findResults[tabId]
      if (live.disposed || current?.requestId !== result.requestId) return
      findResults[tabId] = { ...current, matches: result.matches, activeMatchOrdinal: result.activeMatchOrdinal, finalUpdate: result.finalUpdate }
      publish()
    })
    contents.on('render-process-gone', () => { resetTabMedia(tabId); delete findResults[tabId]; automatedNavigations.delete(tabId) })
    contents.on('did-fail-load', (_event, code, _description, _url, mainFrame) => { if (mainFrame && code !== -3) automatedNavigations.delete(tabId) })
    contents.on('destroyed', () => { if (tabs.get(tabId) === live) { automatedNavigations.delete(tabId); activeAgents.delete(tabId); agentInputOverrides.remove(tabId); agentUnlockTimers.get(tabId)?.(); agentUnlockTimers.delete(tabId) } })
    let invalidate = () => { clickMode.cancelTab(tabId); documents.set(tabId, (documents.get(tabId) ?? 0) + 1); plugins?.invalidate(tabId) }
    contents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => { if (mainFrame) { invalidate(); if (!inPlace) bookmarkPluginPages?.invalidate(tabId) } })
    contents.on('dom-ready', () => { if (!live.disposed && !internalBootstrap() && automationPointerTabs.has(tabId)) showAutomationPointer(tabId) })
    contents.on('dom-ready', () => { if (!live.disposed && !internalBootstrap()) void bookmarkPluginPages?.refresh(tabId); if (!session.private && !live.disposed && !internalBootstrap()) plugins?.hook('page-ready', pluginContext({ paneId: tabId })) })
    contents.on('did-navigate-in-page', (_event, _url, mainFrame) => { if (mainFrame && !live.disposed) void bookmarkPluginPages?.refresh(tabId); if (!session.private && mainFrame && !live.disposed) plugins?.hook('url-change', pluginContext({ paneId: tabId })) })
    contents.once('destroyed', () => {
      if (live.disposed || live.closing || shuttingDown || tabs.get(tabId) !== live) return
      let { tab, pane, window } = tabById(model, tabId)
      if (tab.openerPaneId && window.panes.length === 1) void execute({ method: 'kill-window', args: { window: window.id, confirm: true } }).catch(reportError)
      else void execute({ method: 'tab.close', args: { tab: tab.id } }).catch(reportError)
    })
    contents.on('render-process-gone', () => { virtualMouse.clearVisibility(tabId); invalidate() })
    contents.setZoomMode('isolated')
    contents.setZoomFactor(lockedViewport(tabId) ? 1 : tab.zoom || 1)
    installKeys(contents)
    let panArea = (shield = false) => {
      if (!isLiveTabOpen(live) || !fixedViewport(tabId)) return undefined
      let page = live.view.getBounds(), frame = live.remoteFrame?.getBounds() ?? page, zoom = shield ? 1 : lockedViewport(tabId) ? tabById(model, tabId).pane.zoom || 1 : contents.getZoomFactor()
      return { x: shield || !live.remoteFrame ? 0 : Math.max(0, -page.x) / zoom, y: shield || !live.remoteFrame ? 0 : Math.max(0, -page.y) / zoom, width: Math.min(frame.width, page.width) / zoom, height: Math.min(frame.height, page.height) / zoom, zoom, toggled: viewportPanModes.has(tabId), control: false }
    }
    let pan = (x: number, y: number) => {
      let owner = [...clients.values()].find(owner => owner.window === live.parent)
      if (!owner || !live.remoteFrame || automatedContents.has(contents.id)) return
      let target = owner.floats.get(tabId)?.webContents ?? owner.chrome.webContents
      target.send('viewport-scroll', tabId, x, y)
    }
    live.pagePan = createViewportPan(contents, () => panArea(), viewportPanEvaluator(contents), pan, enabled => setViewportPanMode(tabId, enabled), delta => zoomViewport(tabId, delta))
    live.inputLock = createAgentInputLock(view, () => ({ window: live.parent, bounds: pageRoot(live).getBounds() }), contents => {
      installKeys(contents)
      live.shieldPan = createViewportPan(contents, () => panArea(true), expression => contents.executeJavaScript(expression), pan, enabled => setViewportPanMode(tabId, enabled), delta => zoomViewport(tabId, delta))
      void live.shieldPan.refresh()
      // Keep a newly attached input shield below its controls and any higher floats.
      void scheduleVisuals()
    }, () => {
      let owner = [...clients.values()].find(owner => owner.window === live.parent)
      if (!owner) return
      owner.chrome.webContents.focus()
      owner.chrome.webContents.send('focus-control', 'agent-info', tabId)
    }, agentFeedback)
    refreshAgentInputLock(tabId)
    let recordActivity = () => {
      if (live.disposed || internalBootstrap() || automatedContents.has(contents.id)) return
      let client = model.clients.find(client => client.id === focusedClientId)
      if (!client || clients.get(client.id)?.window !== live.parent || !live.parent?.isFocused() || !visiblePaneIds(client).includes(tabId)) return
      recordWindowVisit(client.id)
      let now = Date.now()
      if (tab.lastUsedBy === 'human' && now - (tab.lastActivityAt ?? 0) < 1000) return
      tab.lastUsedBy = 'human'
      tab.lastActivityAt = now
      save()
      queueWarningRecheck()
    }
    contents.on('before-input-event', (_event, input) => { if (input.type === 'keyDown') recordActivity() })
    contents.on('before-mouse-event', (_event, input) => { if (input.type === 'mouseDown' || input.type === 'mouseMove' && (input.movementX || input.movementY)) recordActivity() })
    let noteMediaInput = () => {
      if (!paneHasMediaInput(tabId, contents)) return
      let origin = pageOrigin(contents.getURL())
      if (origin) mediaInteractions.set(contents, { paneId: tabId, origin, expires: Date.now() + 1000, requested: false })
    }
    contents.on('before-mouse-event', (event, input) => { if (!event.defaultPrevented && input.type === 'mouseUp' && input.button === 'left') noteMediaInput() })
    contents.on('before-input-event', (event, input) => { if (!event.defaultPrevented && !input.isAutoRepeat && (input.type === 'keyDown' && input.key === 'Enter' || input.type === 'keyUp' && input.key === ' ')) noteMediaInput() })
    contents.on('input-event', (_event, input) => { if (input.type === 'mouseWheel') recordActivity() })
    let update = (pageTitle?: string) => {
      if (live.disposed || contents.isDestroyed() || internalBootstrap()) return
      // Bootstrap and new-window blanks must never become a Back destination.
      let history = contents.navigationHistory
      while (history.getActiveIndex() > 0 && history.getEntryAtIndex(0)?.url === 'about:blank') {
        if (!history.removeEntryAtIndex(0)) break
      }
      tab.url = contents.getURL() || tab.url
      tab.title = pageTitle || contents.getTitle() || (tab.url === 'about:blank' ? 'New window' : tab.url)
      if (!session.private && /^https?:\/\//.test(tab.url)) {
        let profile = model.profiles.find(profile => profile.id === pane.profileId)!
        profile.history = recordHistory(profile.history ?? [], tab.url, tab.title, Date.now())
      }
      save()
      void scheduleVisuals()
    }
    contents.on('did-start-loading', () => { loading[tabId] = true; publish(); remotePageNavigated(tabId) })
    contents.on('did-stop-loading', () => { delete loading[tabId]; live.pendingUrl = undefined; publish(); remotePageNavigated(tabId); queueWarningRecheck(); setTimeout(() => requestPreview(tabId, live), 250).unref() })
    contents.on('page-favicon-updated', (_event, urls) => {
      let iconUrl = urls.find(url => /^https?:\/\//i.test(url) || /^data:image\//i.test(url))
      if (!iconUrl) return
      let revision = faviconRevisions.get(tabId)
      void (async () => {
        let icon: string
        if (iconUrl.startsWith('data:')) {
          if (iconUrl.length > 180000) return
          icon = iconUrl
        } else {
          let response = await contents.session.fetch(iconUrl)
          let mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
          if (!response.ok || !mime || !/^image\/(?:png|jpeg|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon)$/.test(mime)) return
          if (Number(response.headers.get('content-length') ?? 0) > 128 * 1024) return
          let reader = response.body?.getReader()
          if (!reader) return
          let chunks: Buffer[] = [], size = 0
          while (true) {
            let part = await reader.read()
            if (part.done) break
            size += part.value.byteLength
            if (size > 128 * 1024) { await reader.cancel(); return }
            chunks.push(Buffer.from(part.value))
          }
          if (!size) return
          icon = `data:${mime};base64,${Buffer.concat(chunks).toString('base64')}`
        }
        if (live.disposed || faviconRevisions.get(tabId) !== revision) return
        favicons[tabId] = icon
        faviconCache.set(pane.profileId, contents.getURL() || tab.url, icon, session.private ? session.id : undefined)
        publish()
      })().catch(() => undefined)
    })
    contents.on('page-title-updated', (_event, title) => update(title))
    contents.on('before-mouse-event', (_event, mouse) => {
      if (mouse.type === 'mouseDown') {
        let owner = [...clients.values()].find(client => client.window === live.parent)
        owner?.chrome.webContents.send('focus-control', 'dismiss')
        owner?.floats.get(tabId)?.webContents.send('focus-control', 'dismiss')
      }
    })
    contents.on('focus', () => { syncPageSelection(contents, true) })
    contents.on('did-navigate', (_event, url) => {
      if (!session.private && requestedHistoryUrl && requestedHistoryUrl !== url && /^https?:\/\//.test(requestedHistoryUrl)) {
        let profile = model.profiles.find(profile => profile.id === pane.profileId)!
        profile.history = recordHistory(profile.history ?? [], requestedHistoryUrl, requestedHistoryUrl, Date.now())
      }
      requestedHistoryUrl = undefined
      live.unloadGuard?.cancel(); live.pendingUrl = undefined; update(); remotePageNavigated()
    })
    contents.on('did-navigate-in-page', () => { update(); queueWarningRecheck(); remotePageNavigated() })
    let refreshViewportEmulation = () => {
      if (live.disposed || !lockedViewport(tabId)) return
      live.viewportEmulation = undefined
      void scheduleVisuals()
    }
    contents.on('dom-ready', refreshViewportEmulation)
    contents.on('did-finish-load', () => {
      refreshViewportEmulation()
      // Navigation can replace Chromium's emulated native surface. Reapply its fit.
      if (pane.device && live.deviceScale !== undefined) void applyDeviceMetrics(contents, pane.device, live.deviceScale).catch(reportError)
    })
    // Chromium finishes its internal error document too; a new navigation clears the failure.
    contents.on('did-finish-load', () => { navigationCrashMarker.clear(tabId); update(); if (!session.private) void maintainCache(pane.profileId).catch(reportError) })
    contents.on('render-process-gone', (_event, details) => { navigationCrashMarker.clear(tabId); setNavigationError(tabId, `Page process ${details.reason}. Reload to recover.`); publish(); remotePageNavigated(tabId); void scheduleVisuals() })
    contents.on('did-fail-load', (_event, code, description, failedUrl, mainFrame) => { if (mainFrame) navigationCrashMarker.clear(tabId, failedUrl); if (mainFrame && code !== -3) { setNavigationError(tabId, description, failedUrl); publish(); remotePageNavigated(tabId); void scheduleVisuals() } })
    let openLinkWindow = (url: string, activate: boolean, options?: Electron.BrowserWindowConstructorOptions & { webContents?: WebContents }, loadOptions?: Electron.LoadURLOptions, backToOpener = false) => {
      let created = newWindow(`window-${session.windows.length + 1}`, pane.profileId, true, model)
      let added = created.panes[0]
      added.device = session.device
      initializeFingerprint(created,added)
      added.openerPaneId = tabId
      keepMotions(tabId, added.id)
      added.backToOpener = backToOpener
      if (!options?.webContents) { added.url = url; added.title = url }
      session.windows.push(created)
      let owner = model.clients.find(client => client.id === focusedClientId && visiblePaneIds(client).includes(pane.id))
      if (activate && owner) { owner.sessionId = session.id; owner.windowId = created.id; owner.paneId = created.panes[0].id }
      if (!activate && !options && !backToOpener) {
        deferredTabs.add(added.id)
        if (loadOptions) deferredLinkLoads.set(added.id, loadOptions)
        changed(); return undefined
      }
      if (!options) {
        if (added.device || loadOptions) {
          let popup = createLiveTab(added.id, false)
          void popup.ready.then(() => { if (isLiveTabOpen(popup)) return popup.contents.loadURL(url, loadOptions) }).catch(reportError)
        }
        changed(); return undefined
      }
      let popup = createLiveTab(added.id, false, options)
      if (!options.webContents) void popup.ready.then(() => { if (isLiveTabOpen(popup)) return popup.contents.loadURL(url, loadOptions) }).catch(reportError)
      changed()
      return popup.contents
    }
    contents.setWindowOpenHandler(details => {
      if (interactiveOnly) return { action:'deny' }
      // Chromium loads allowed background popups before their tab is selected.
      // Keep only their destination until activation creates the page instead.
      if (details.disposition === 'background-tab' || profile.fingerprintLock || pane.device || paneConnectionId(pane) !== defaultConnectionId(profile)) {
        setTimeout(() => { try { if (!live.disposed) openLinkWindow(details.url, !pane.device && details.disposition !== 'background-tab', undefined, { httpReferrer: details.referrer, ...(details.postBody ? { postData: details.postBody.data, extraHeaders: `content-type: ${details.postBody.contentType}` } : {}) }, details.disposition !== 'background-tab') } catch (error) { reportError(error) } }, 100)
        return { action: 'deny' }
      }
      return {
        action: 'allow', outlivesOpener: true,
        createWindow: options => openLinkWindow(details.url, details.disposition !== 'background-tab', options as Electron.BrowserWindowConstructorOptions & { webContents?: WebContents }, { httpReferrer: details.referrer, ...(details.postBody ? { postData: details.postBody.data, extraHeaders: `content-type: ${details.postBody.contentType}` } : {}) }, details.disposition !== 'background-tab')!,
      }
    })
    contents.on('update-target-url', (_event, url) => {
      let owner = [...clients.values()].find(client => client.window === live.parent)
      if (!owner) return
      owner.linkUrl = url
      owner.linkTabId = url ? tabId : undefined
      owner.linkPreview.webContents.send('link-preview', url)
      publish()
    })
    contents.on('context-menu', (event, params) => {
      event.preventDefault()
      let entry = [...clients].find(([, client]) => client.window === live.parent)
      if (!entry) return
      let [clientId, owner] = entry
      let show = async () => {
        let linkUrl = params.linkURL
        let selectionText = params.selectionText.trim()
        let frame = params.frame && !params.frame.isDestroyed() ? params.frame : contents.mainFrame
        if (!linkUrl && !frame.isDestroyed()) {
          let result = await frame.executeJavaScript(contextLinkExpression(params.x, params.y)).catch(() => undefined)
          linkUrl = resolvedContextLink(result)
        }
        if (linkUrl && !selectionText && params.frame && !params.frame.isDestroyed()) void params.frame.executeJavaScript('globalThis.getSelection()?.removeAllRanges()').catch(reportError)
        if (contents.isDestroyed() || owner.window.isDestroyed()) return
        let template: Electron.MenuItemConstructorOptions[] = []
        if (selectionText) template.push(
          ...(process.platform === 'darwin' ? [{ label: 'Look Up', click: () => contents.showDefinitionForSelection() }] : []),
          { label: 'Translate', click: () => { void execute({ method: 'new-pane', args: { pane: tabById(model, tabId).pane.id, client: clientId, url: `https://translate.google.com/?sl=auto&tl=en&text=${encodeURIComponent(selectionText)}&op=translate` } }, clientId).catch(reportError) } },
          { type: 'separator' },
        )
        if (params.isEditable && params.misspelledWord) {
          template.push(
            ...params.dictionarySuggestions.map(suggestion => ({ label: suggestion, click: () => contents.replaceMisspelling(suggestion) })),
            ...(params.dictionarySuggestions.length ? [{ type: 'separator' as const }] : []),
            { label: 'Add to dictionary', click: () => { contents.session.addWordToSpellCheckerDictionary(params.misspelledWord) } },
            { type: 'separator' },
          )
        }
        if (linkUrl) {
          let openLinkPane = (axis?: 'horizontal' | 'vertical') => {
            if (!isLiveTabOpen(live)) return
            void execute({ method: axis ? 'split-window' : 'new-pane', args: { client: clientId, pane: pane.id, profile: pane.profileId, url: linkUrl, link: true, axis } }, clientId).catch(reportError)
          }
          template.push(
            { label: 'Open link', click: () => { if (isLiveTabOpen(live)) void guardedLoad(live, linkUrl).catch(reportError) } },
            { label: 'Open link in…', submenu: [
              { label: 'New window', click: () => { openLinkWindow(linkUrl, true) } },
              { label: 'Floating pane', click: () => openLinkPane() },
              { label: 'Right pane', click: () => openLinkPane('horizontal') },
              { label: 'Bottom pane', click: () => openLinkPane('vertical') },
            ] },
            { label: 'Copy link address', click: () => clipboard.writeText(linkUrl) },
          )
        } else if (!selectionText) {
          let navigation = contents.navigationHistory
          template.push(
            ...paneMenu(tabById(model, tabId).pane.id, [...clients].find(([, live]) => live === owner)![0]),
            { type: 'separator' },
            { label: 'Back', enabled: navigation.canGoBack(), click: () => guardedNavigation(live, () => navigation.goBack()) },
            { label: 'Forward', enabled: navigation.canGoForward(), click: () => guardedNavigation(live, () => navigation.goForward()) },
            { label: 'Reload', click: () => { void execute({ method: 'reload', args: { tab: tabId } }, clientId).catch(reportError) } },
          )
        }
        if (selectionText || params.isEditable) template.push(
          ...(template.at(-1)?.type === 'separator' ? [] : [{ type: 'separator' as const }]),
          ...(params.isEditable ? [{ role: 'cut' as const }, { role: 'paste' as const }] : []),
          { role: 'copy' },
          { role: 'selectAll' },
        )
        if (params.mediaType === 'image') template.push(
          { type: 'separator' },
          { label: 'Copy image', enabled: params.hasImageContents, click: () => contents.copyImageAt(params.x, params.y) },
          { label: 'Copy image address', enabled: !!params.srcURL, click: () => clipboard.writeText(params.srcURL) },
          { label: 'Save image', enabled: !!params.srcURL, click: () => contents.downloadURL(params.srcURL) },
        )
        Menu.buildFromTemplate(template).popup({ window: owner.window, frame: frame.isDestroyed() ? undefined : frame })
      }
      void show().catch(reportError)
    })
    if (load && (restoringDocument || initialUrl !== 'about:blank')) {
      let navigate = async () => {
        await live.ready
        if (!isLiveTabOpen(live) || live.initialHistory?.cancelled) return
        if (!session.private) navigationCrashMarker.mark(pane.id, tabId, initialUrl)
        if (restoringDocument) {
          live.initialHistory!.started = true
          await settlePageNavigation(contents, goToPageHistory(contents, savedHistory!.index))
          if (isLiveTabOpen(live) && live.initialHistory && !live.initialHistory.cancelled) {
            contents.navigationHistory.removeEntryAtIndex(live.initialHistory.blankIndex)
            live.initialHistory = undefined
          }
        }
        else await loadPage(contents, initialUrl, initialLoadOptions)
      }
      let result = (serializedRestore ? queueRestoredNavigation(navigate) : navigate()).then(() => { navigationCrashMarker.clear(tabId, initialUrl) })
      live.initialNavigation = result
      void result.catch(error => { navigationCrashMarker.clear(tabId, initialUrl); if (!live.disposed && !navigationAborted(error)) { setNavigationError(tabId, errorText(error), initialUrl); publish() } })
    }
    return live
  }
  let interruptHistoryRestore = async (live: LiveTab) => {
    let restore = live.initialHistory
    if (!restore || restore.cancelled) return
    restore.cancelled = true
    let navigation = live.initialNavigation
    live.initialNavigation = undefined
    let wasLoading = live.contents.isLoading()
    live.contents.stop()
    // Drain the stopped request's abort before loadURL for the same URL installs
    // its listeners; otherwise Electron can reject the new request with it.
    if (restore.started && wasLoading) await navigation?.catch(() => undefined)
    if (!isLiveTabOpen(live)) return
    let history = live.contents.navigationHistory
    if (history.getActiveIndex() === restore.blankIndex) {
      // A new URL replaces forward history. Keep the saved current entry behind
      // the bootstrap page, then remove that page once the new URL commits.
      for (let index = restore.blankIndex - 1; index > restore.index; index--) {
        if (history.removeEntryAtIndex(index)) restore.blankIndex--
      }
      live.contents.once('did-navigate', () => {
        if (live.contents.isDestroyed()) return
        history.removeEntryAtIndex(restore.blankIndex)
        if (live.initialHistory === restore) live.initialHistory = undefined
      })
    } else {
      history.removeEntryAtIndex(restore.blankIndex)
      live.initialHistory = undefined
    }
  }
  let ensureLiveTab = async (tabId: string, load = true) => {
    assertAgentTarget(tabId)
    let { tab, pane } = tabById(model, tabId)
    if (accountBlocked(paneConnectionId(pane))) throw new Error('ACCOUNT_HOST_INACTIVE')
    await idleRelease.get(tabId)
    assertAgentTarget(tabId)
    deferredTabs.delete(tabId)
    idleUnloaded.delete(tabId)
    lastTabUse.set(tabId, Date.now())
    let live = tabs.get(tabId) ?? createLiveTab(tabId, load)
    await live.ready
    if (!isLiveTabOpen(live) || tabs.get(tabId) !== live) throw new Error(`Tab ${tabId} was closed while loading`)
    if (!load) await interruptHistoryRestore(live)
    if (load && live.initialNavigation) {
      try { await live.initialNavigation }
      catch (error) { live.initialNavigation = undefined; throw error }
      live.initialNavigation = undefined
    } else if (load && !live.pendingNavigation && !live.contents.getURL() && tab.url !== 'about:blank') await loadPage(live.contents, tab.url)
    if (!isLiveTabOpen(live) || tabs.get(tabId) !== live) throw new Error(`Tab ${tabId} was closed while loading`)
    return live
  }
  let tabIsVisible = (tabId: string) => model.clients.some(client => {
    let owner = clients.get(client.id)
    return owner && !owner.window.isDestroyed() && owner.window.isVisible() && !owner.window.isMinimized() && visiblePaneIds(client).includes(tabId)
  })
  let unloadProtected = (tabId: string, live: LiveTab, managedIdle: boolean, idleAutomation = false) => {
    let { pane, tab, session } = tabById(model, tabId)
    let contents = live.contents
    let token = tabAutomation.get(tabId)
    if (token && !automation?.hasLease(token)) tabAutomation.delete(tabId)
    // Disposal cancels unattended iframe storage prompts without saving a decision.
    let unattended = managedIdle && idleAccountHost && clients.size === 0
    return tab.keepAlive || mediaTabs.has(tabId) || session.private || remotePages.has(tabId) || remoteSizes.has(tabId) || tabIsVisible(tabId) || tabQueues.has(tabId) || tabAutomation.has(tabId) || !idleAutomation && agentInputDue(tabId) || !!fingerprintCaptures.get(tabId)?.size || !!controls.get(session.id)
      || live.disposed || !!live.closing || !idleAutomation && !!live.initialHistory && !live.initialHistory.cancelled || contents.isDestroyed() || !idleAutomation && contents.isLoading() || contents.isCurrentlyAudible() || contents.isDevToolsOpened()
      || [...permissions.values()].some(request => request.paneId === tabId && (!unattended || request.permission !== 'storage-access' || request.origin === pageOrigin(contents.getURL())))
      || downloads.some(download => download.profileId === pane.profileId && download.active)
  }
  let idleAutomationPage = (tabId: string, last: number) => {
    let configured = configuration?.memory.agentIdleUnloadMinutes ?? 0
    if (!configured && !idleAutomationProfile) return false
    let { pane, session } = tabById(model, tabId)
    let profile = resolve(model.profiles, pane.profileId, 'Profile')
    let minutes = configured || (profile.name === idleAutomationProfile ? 5 : 0)
    if (!minutes || Date.now() - Math.max(last, activeAgents.get(tabId)?.lastUsed ?? 0) < minutes * 60_000) return false
    return profile.background && pane.lastUsedBy === 'agent'
      && !controls.get(session.id) && !managedConnection(pane)
      && !attention.active().some(request => request.pane === tabId)
      && !automationSafety?.status().profiles.some(usage => usage.profileId === profile.id && usage.warning)
  }
  let canUnloadIdleTab = async (tabId: string, live: LiveTab, budget = false) => {
    let { pane, tab } = tabById(model, tabId)
    let contents = live.contents
    if (budget) {
      // Cookies and scripts are normal page state. Protect edited controls in all
      // frames, while allowing ordinary authenticated applications to be unloaded.
      let inspections = contents.mainFrame.framesInSubtree.map(frame => frame.executeJavaScript(`(() => {
        if ([...document.querySelectorAll('[contenteditable]:not([contenteditable="false"])')].some(field => field.textContent?.trim())) return false;
        return ![...document.querySelectorAll('input,textarea,select')].some(field => {
          if (field instanceof HTMLSelectElement) {
            let options = [...field.options];
            if (field.multiple) return options.some(option => option.selected !== option.defaultSelected);
            let initial = options.findLastIndex(option => option.defaultSelected);
            return field.selectedIndex !== (initial < 0 && options.length ? 0 : initial);
          }
          if (field instanceof HTMLInputElement && ['checkbox','radio'].includes(field.type)) return field.checked !== field.defaultChecked;
          return field.value !== field.defaultValue;
        });
      })()`))
      return await Promise.race([Promise.all(inspections).then(values => values.every(value => value === true)), sleep(2000).then(() => false)])
    }
    if (scriptTouchedTabs.has(tabId) || resolve(model.profiles, pane.profileId, 'Profile').background) return false
    if (contents.mainFrame.framesInSubtree.length !== 1) return false
    let url = contents.getURL() || tab.url
    if (!url || !['about:', 'http:', 'https:'].includes(new URL(url).protocol)) return false
    if (url.startsWith('http')) {
      if ((await contents.session.cookies.get({ url })).length) return false
      if (browserSettings().userscripts.some(script => script.enabled)) return false
      let origin = pageOrigin(url)
      if ([...permissionGrants].some(([key, allowed]) => allowed && key.startsWith(`${pane.profileId}|${origin}|`))) return false
    }
    if (Object.values(configuration?.plugins ?? {}).some(plugin => plugin.enabled && plugin.hooks)) return false
    if (plugins?.runs().some(run => run.status === 'running' || run.status === 'queued')) return false
    let inspection = contents.executeJavaScript(`(() => {
      if (window.onbeforeunload || document.scripts.length || document.querySelector('form,input,textarea,select,[contenteditable],iframe,video,audio,object,embed')) return false;
      if (performance.getEntriesByType('resource').some(entry => entry.initiatorType === 'script')) return false;
      try { return localStorage.length === 0 && sessionStorage.length === 0 } catch { return location.protocol === 'about:' }
    })()`)
    return await Promise.race([inspection, sleep(2000).then(() => false)]) === true
  }
  let checkIdleTabs = async () => {
    let minutes = configuration?.memory.idleUnloadMinutes ?? 0
    let limit = configuration?.memory.maxLoadedBackgroundPages ?? DEFAULT_MEMORY.maxLoadedBackgroundPages
    if ((!minutes && !limit && !unloadIdleAccountPages && !idleAutomationProfile && !configuration?.memory.agentIdleUnloadMinutes) || idleCheckRunning || shuttingDown) return
    idleCheckRunning = true
    try {
      let hidden = [...tabs].filter(([id, live]) => !remotePages.has(id) && !live.disposed && !live.contents.isDestroyed() && !tabIsVisible(id))
      let recent = () => recentBackgroundPanes(model.sessions, model.clients.filter(client => clients.has(client.id)), new Set(hidden.map(([id]) => id)), lastPaneVisit)
      let positions = new Map(recent().order.map((id, index) => [id, index]))
      hidden.sort(([a], [b]) => (positions.get(b) ?? Infinity) - (positions.get(a) ?? Infinity) || (lastTabUse.get(a) ?? 0) - (lastTabUse.get(b) ?? 0))
      let excess = limit ? Math.max(0, hidden.length - limit) : 0
      for (let [tabId, live] of hidden) {
        if (tabs.get(tabId) !== live || remotePages.has(tabId)) continue
        let last = lastTabUse.get(tabId) ?? Date.now()
        let budget = excess > 0
        let managedIdle = unloadIdleAccountPages && !!model.accountSeals?.[tabId] && Date.now() - last >= 5 * 60_000
        let idleAutomation = idleAutomationPage(tabId, last)
        let retained = () => !managedIdle && !idleAutomation && recent().retained.has(tabId)
        if (retained() || !budget && !managedIdle && !idleAutomation && (!minutes || Date.now() - last < minutes * 60_000)) continue
        try {
          if (unloadProtected(tabId, live, managedIdle, idleAutomation) || !idleAutomation && !await canUnloadIdleTab(tabId, live, budget || managedIdle)) continue
          if (tabs.get(tabId) !== live || unloadProtected(tabId, live, managedIdle, idleAutomation) || lastTabUse.get(tabId) !== last || retained()) continue
          let history = live.contents.navigationHistory
          let saved = { entries: history.getAllEntries(), index: history.getActiveIndex() }
          if (live.initialHistory && (idleAutomation || live.initialHistory.cancelled) && saved.index === live.initialHistory.blankIndex) {
            saved.entries.splice(live.initialHistory.blankIndex, 1)
            saved.index = live.initialHistory.index
          }
          idleHistory.set(tabId, saved)
          idleClosing.add(tabId)
          let release = (async () => {
            try {
              // Dedicated automation pages can be released even when the renderer
              // cannot answer unload handlers. Keep the model, history and profile.
              if ((idleAutomation || await closeLiveTab(tabId)) && tabs.get(tabId) === live) {
                idleUnloaded.add(tabId)
                disposeTab(tabId, { keepFavicon: true })
                excess--
                void scheduleVisuals()
              } else idleHistory.delete(tabId)
            } finally { idleClosing.delete(tabId) }
          })()
          idleRelease.set(tabId, release)
          try { await release } finally { if (idleRelease.get(tabId) === release) idleRelease.delete(tabId) }
        } catch (error) { reportError(error) }
      }
    } finally { idleCheckRunning = false }
  }
  let schedulePageLimit = () => {
    if (pageLimitTimer || shuttingDown || !configuration?.memory.maxLoadedBackgroundPages) return
    pageLimitTimer = setTimeout(() => { pageLimitTimer = undefined; void checkIdleTabs() }, 1000)
    pageLimitTimer.unref()
  }
  let keepClientFocus = (live: LiveTab) => {
    if (!live.parent.isDestroyed() && live.parent.isFocused() && !live.contents.isDestroyed() && live.contents.isFocused()) {
      let client = [...clients.values()].find(client => client.window === live.parent)
      client?.chrome.webContents.focus()
    }
  }
  let requestDialog = (clientId: string, options: MessageDialogOptions) => {
    let buttons = options.buttons?.length ? options.buttons : ['OK']
    let defaultId = options.defaultId ?? 0, cancelId = options.cancelId ?? 0
    let owner = clients.get(clientId)
    if (!owner || owner.window.isDestroyed()) return { result: Promise.resolve(cancelId), cancel: () => undefined }
    dialogPrompts.get(clientId)?.cancel()
    let resolve!: (response: number) => void
    let result = new Promise<number>(done => { resolve = done })
    let requestId = id('dialog')
    let respond = (response: number) => {
      if (dialogPrompts.get(clientId)?.prompt.id !== requestId) return
      dialogPrompts.delete(clientId); publish(); resolve(response)
    }
    let cancel = () => respond(cancelId)
    dialogPrompts.set(clientId, { prompt: { id: requestId, message: options.message, detail: options.detail, buttons, defaultId, cancelId, stacked: options.stacked }, respond, cancel })
    overlays.add(clientId); publish()
    void scheduleVisuals().then(() => {
      if (dialogPrompts.get(clientId)?.prompt.id === requestId && owner.window.isFocused()) owner.chrome.webContents.focus()
    }).catch(error => { reportError(error); cancel() })
    return { result, cancel }
  }
  let visibleClient = () => ([...clients].find(([clientId, owner]) => clientId === focusedClientId && owner.window.isVisible())
    ?? [...clients].find(([, owner]) => owner.window.isVisible() && !owner.window.isMinimized()))?.[0]
  let showMessageDialog = async (options: MessageDialogOptions) => {
    let clientId = visibleClient()
    // An application-menu message can also open when there is no browser window.
    if (!clientId) return dialog.showMessageBox(options)
    return { response: await requestDialog(clientId, options).result }
  }
  let paneViewers = (tabId: string) => [...clients].filter(([id, owner]) => owner.window.isVisible() && !owner.window.isMinimized() && model.clients.some(client => client.id === id && visiblePaneIds(client).includes(tabId)))
  let pageViewer = (contents: WebContents) => {
    let tabId = [...tabs].find(([, live]) => live.contents === contents)?.[0]
    let viewers = tabId ? paneViewers(tabId) : []
    return (viewers.find(([id]) => id === focusedClientId) ?? viewers[0])?.[0]
  }
  let choosePasskey = createPasskeyChooser((contents, options) => {
    let viewer = pageViewer(contents)
    if (!viewer) return undefined
    // A page must not replace another open question.
    if (dialogPrompts.has(viewer)) return { result: Promise.resolve(options.cancelId ?? 0), cancel: () => undefined }
    return requestDialog(viewer, options)
  })
  let securityKeyPrompts = createSecurityKeyPrompts((contents, options) => {
    // The key waits even when its page is out of view.
    let viewer = pageViewer(contents) ?? visibleClient()
    return viewer && !dialogPrompts.has(viewer) ? requestDialog(viewer, options) : undefined
  })
  let confirmUnload = (tabId: string) => {
    let live = tabs.get(tabId)
    // Address suggestions can park the page before its navigation is blocked.
    // Its logical viewer still owns the prompt while the native view is parked.
    let viewers = paneViewers(tabId)
    let entry = [...clients].find(([, owner]) => owner.window === live?.parent && owner.window.isVisible())
      ?? viewers.find(([id]) => id === focusedClientId) ?? viewers[0]
    if (!entry) return { result: Promise.resolve(false), cancel: () => undefined }
    let request = requestDialog(entry[0], { message: 'Leave this site?', detail: 'Changes you made may not be saved.', buttons: ['Stay', 'Leave'], defaultId: 1, cancelId: 0 })
    return { result: request.result.then(response => response === 1), cancel: request.cancel }
  }
  let guardedLoad = (live: LiveTab, url: string, options?: Electron.LoadURLOptions) => live.unloadGuard?.run(() => loadPage(live.contents, url, options), undefined) ?? loadPage(live.contents, url, options)
  let guardedNavigation = (live: LiveTab, action: () => void) => {
    let interrupt: () => void = () => undefined
    let attempt = () => new Promise<void>((resolve, reject) => {
      let contents = live.contents
      let cleanup = () => {
        contents.off('did-navigate', finish); contents.off('did-stop-loading', finish); contents.off('destroyed', finish)
        if (live.cancelNavigation === finish) live.cancelNavigation = undefined
      }
      let finish = () => { cleanup(); resolve() }
      interrupt = finish; live.cancelNavigation = finish
      contents.once('did-navigate', finish); contents.once('did-stop-loading', finish); contents.once('destroyed', finish)
      try { action() } catch (error) { cleanup(); reject(error) }
    })
    void (live.unloadGuard?.run(attempt, undefined, () => interrupt()) ?? attempt()).catch(reportError)
  }
  let closeLiveTab = (tabId: string): Promise<boolean> => {
    let live = tabs.get(tabId)
    if (!live || live.contents.isDestroyed()) return Promise.resolve(true)
    if (live.closing) return Promise.resolve(false)
    let attempt = () => new Promise<boolean>(resolve => {
      let finish = (closed: boolean) => {
        live.contents.off('destroyed', destroyed)
        live.cancelClose = undefined
        resolve(closed)
      }
      let destroyed = () => finish(true)
      live.cancelClose = () => finish(false)
      live.contents.once('destroyed', destroyed)
      try { live.contents.close({ waitForBeforeUnload: true }) }
      catch (error) { finish(false); reportError(error) }
    })
    let closing = Promise.resolve().then(() => idleClosing.has(tabId) ? attempt() : live.unloadGuard?.run(attempt, false) ?? attempt())
    live.closing = closing
    void closing.finally(() => { if (live.closing === closing) live.closing = undefined })
    return closing
  }
  let disposeTab = (tabId: string, { keepFavicon = false } = {}) => {
    proxyNavigationRecovery.clear(tabId)
    viewportPanModes.delete(tabId)
    previewRefresh.remove(tabId)
    activeAgents.delete(tabId)
    agentInputOverrides.remove(tabId)
    agentUnlockTimers.get(tabId)?.(); agentUnlockTimers.delete(tabId)
    automatedNavigations.delete(tabId)
    let automationToken = tabAutomation.get(tabId)
    if (automationToken) { try { automation?.release(automationToken) } catch { /* Lease already expired. */ } }
    tabAutomation.delete(tabId)
    bookmarkPluginPages?.dispose(tabId)
    pageTools?.dispose(tabId)
    filters?.reset(tabId)
    documents.set(tabId, (documents.get(tabId) ?? 0) + 1); plugins?.invalidate(tabId)
    let live = tabs.get(tabId)
    if (live) {
      keepClientFocus(live)
      live.unloadGuard?.cancel()
      live.disposed = true
      let destroyed = live.contents.isDestroyed()
      clearViewportInput(live.contents)
      live.viewportEmulation = undefined
      if (!live.parent.isDestroyed()) live.parent.contentView.removeChildView(pageRoot(live))
      live.remoteFrame?.removeChildView(live.view)
      if (live.camera && !live.parent.isDestroyed()) live.parent.contentView.removeChildView(live.camera)
      live.camera?.webContents.close()
      live.inputLock?.dispose()
      if (!destroyed) live.contents.close({ waitForBeforeUnload: false })
      tabs.delete(tabId)
      virtualMouse.forget(tabId)
      automationPointerTabs.delete(tabId)
    }
    if (!model.sessions.some(session => session.remote && session.windows.some(window => window.panes.some(pane => pane.id === tabId)))) remotePages.delete(tabId)
    resetTabMedia(tabId)
    for (let [requestId, request] of permissions) if (request.paneId === tabId) {
      permissions.delete(requestId)
      for (let reply of request.replies) reply(false)
    }
    delete security[tabId]
    clearNavigationError(tabId)
    delete loading[tabId]
    delete audio[tabId]
    if (!keepFavicon) delete favicons[tabId]
    faviconRevisions.delete(tabId)
    delete findResults[tabId]
    lastTabUse.delete(tabId)
    scriptTouchedTabs.delete(tabId)
    if (!idleUnloaded.has(tabId)) idleHistory.delete(tabId)
  }
  let paneIsUnvisited = (pane: Pane) => {
    let live = tabs.get(pane.id)
    if (pane.url !== 'about:blank') return false
    if (!live) return true
    if (live.pendingUrl && live.pendingUrl !== 'about:blank' || live.pendingNavigation || live.contents.isDestroyed()) return false
    return (!live.contents.getURL() || live.contents.getURL() === 'about:blank') && !live.contents.navigationHistory.getAllEntries().some(entry => entry.url !== 'about:blank')
  }
  let reassignablePanes = (session: WorkspaceSession, onePane = false) => {
    let panes = session.windows.length === 1 ? session.windows[0].panes : []
    if (!panes.length || onePane && panes.length !== 1 || panes.some(pane => pane.profileId !== session.defaultProfileId || !paneIsUnvisited(pane))) return undefined
    return panes
  }
  let visiblePaneIds = (client: Client) => client.zoomedPaneId ? [client.zoomedPaneId] : model.sessions.find(session => session.id === client.sessionId)?.windows.find(window => window.id === client.windowId)?.panes.map(pane => pane.id) ?? []
  let paneMenu = (paneId: string, clientId: string): Electron.MenuItemConstructorOptions[] => {
    let { window } = paneById(model, paneId)
    let floating = window.floating?.some(item => item.paneId === paneId)
    let invoke = (method: string, args: Record<string, unknown> = {}) => { void execute({ method, args: { pane: paneId, client: clientId, ...args } }).catch(reportError) }
    return [
      { label: floating ? 'Return to Split' : 'Float Pane', click: () => invoke(floating ? 'join-pane' : 'break-pane', { floating: true }) },
      ...(floating ? [{ label: 'Move to Window', submenu: model.sessions.flatMap(session => session.windows.filter(candidate => candidate !== window).map(candidate => ({ label: `${session.name}: ${candidate.name}`, click: () => invoke('move-pane', { window: candidate.id }) }))) }] : []),
      { label: 'Close Pane', click: () => invoke('kill-pane') },
    ]
  }
  let floatRect = (client: Client, placement: NonNullable<InternalWindow['floating']>[number]) => {
    let rect = clampFloat(placement, client.width, client.height - 28)
    return { ...rect, y: rect.y + (configuration?.statusBar === 'bottom' ? 0 : 28) }
  }
  let floatBounds = (client: Client, paneId: string): Bounds | undefined => {
    if (client.zoomedPaneId) return
    let { window, pane } = paneById(model, paneId)
    let placement = window.floating?.find(item => item.paneId === paneId)
    if (!placement) return
    let rect = floatRect(client, placement)
    let reported = clients.get(client.id)?.floatingBounds.get(paneId)
    if (fixedViewport(paneId) && reported) return { ...reported, x: rect.x + reported.x, y: rect.y + reported.y }
    return { paneId: pane.id, x: rect.x + FLOAT_CONTENT_INSET, y: rect.y + FLOAT_HEADER + FLOAT_CONTENT_VERTICAL_INSET, width: Math.max(1, rect.width - FLOAT_CONTENT_INSET * 2), height: Math.max(1, rect.height - FLOAT_HEADER - FLOAT_CONTENT_VERTICAL_INSET * 2) }
  }
  let pageRadius = (clientId: string, paneId: string) => {
    if (model.clients.find(client => client.id === clientId)?.zoomedPaneId) return 0
    let { window } = paneById(model, paneId)
    if (window.floating?.some(item => item.paneId === paneId)) return FLOAT_PAGE_RADIUS
    return window.layout?.kind === 'split' ? SPLIT_PAGE_RADIUS : 0
  }
  let prepareFloats = (client: Client, live: LiveClient) => {
    let window = model.sessions.flatMap(session => session.windows).find(window => window.id === client.windowId)
    let visible = client.zoomedPaneId ? [] : window?.floating ?? []
    for (let [paneId, frame] of live.floats) if (!visible.some(item => item.paneId === paneId)) {
      if (findResults[paneId]?.clientId === client.id) clearFind(paneId)
      live.window.contentView.removeChildView(frame); frame.webContents.close(); live.floats.delete(paneId); live.floatingBounds.delete(paneId)
    }
    for (let placement of visible) {
      let frame = live.floats.get(placement.paneId)
      if (!frame) {
        frame = new WebContentsView({ webPreferences: { preload: path.join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false } })
        frame.setBorderRadius(FLOAT_RADIUS)
        live.floats.set(placement.paneId, frame)
        live.window.contentView.addChildView(frame)
        frame.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
        frame.webContents.on('will-navigate', event => event.preventDefault())
        frame.webContents.on('focus', () => { live.pageFocused = false })
        installKeys(frame.webContents)
        let hash = `float=${placement.paneId}`
        let ready = process.env.ELECTRON_RENDERER_URL ? frame.webContents.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${hash}`) : frame.webContents.loadFile(path.join(import.meta.dirname, '../renderer/index.html'), { hash })
        let contents = frame.webContents
        // The URL input can retain DOM focus when a sibling native view takes focus.
        contents.on('blur', () => { if (!contents.isDestroyed()) contents.send('focus-control', 'blur-address') })
        void ready.then(() => {
          publish()
          let pane = window?.panes.find(pane => pane.id === placement.paneId)
          if (!contents.isDestroyed() && pane?.url === 'about:blank' && client.paneId === pane.id && focusedClientId === client.id && live.window.isFocused()) contents.focus()
        }).catch(reportError)
      }
      let { x, y, width, height } = floatRect(client, placement)
      frame.setBounds({ x, y, width, height })
      frame.setVisible(!overlays.has(client.id) || keepsPages(client.id))
    }
  }
  let moveView = (live: LiveTab, parent: BaseWindow) => {
    if (live.parent === parent || live.disposed) return
    live.refreshSwipe?.cancel()
    // Keep the native client's first responder valid when parking its focused page.
    // Reparenting a focused view directly into a hidden host can resign the client.
    keepClientFocus(live)
    clearViewportInput(live.contents)
    if (!live.parent.isDestroyed()) live.parent.contentView.removeChildView(pageRoot(live))
    if (live.camera && !live.parent.isDestroyed()) live.parent.contentView.removeChildView(live.camera)
    parent.contentView.addChildView(pageRoot(live))
    if (live.camera) parent.contentView.addChildView(live.camera)
    live.parent = parent
  }
  let capturePreview = (tabId: string, live: LiveTab) => {
    // Preview work must never hold up detaching or attaching native views.
    if (snapshotPending.has(tabId)) return snapshotPending.get(tabId)
    if (shuttingDown || !isLiveTabOpen(live) || tabs.get(tabId) !== live || loading[tabId] || tabQueues.has(tabId) || snapshotPending.size >= 4) return
    if (!/^(https?:|file:)/.test(live.contents.getURL())) return
    let url = live.contents.getURL()
    let pending = Promise.race([
      capturePageFrame(live.contents),
      sleep(3000).then(() => { throw new Error('Preview capture timed out') }),
    ]).then(image => {
      if (!shuttingDown && tabs.get(tabId) === live && isLiveTabOpen(live) && live.contents.getURL() === url) {
        if (image.isEmpty()) return
        let size = image.getSize(), scale = Math.min(1, 960 / size.width, 720 / size.height)
        if (scale < 1) image = image.resize({ width: Math.round(size.width * scale), height: Math.round(size.height * scale) })
        previewCache.set(tabId, { image: `data:image/jpeg;base64,${image.toJPEG(65).toString('base64')}`, capturedAt: Date.now() }); publish()
      }
    }).catch(() => undefined).finally(() => snapshotPending.delete(tabId))
    snapshotPending.set(tabId, pending)
    return pending
  }
  let previewRefresh = createPreviewRefresh({
    exists: pane => { let live = tabs.get(pane); return !!live && isLiveTabOpen(live) && /^(https?:|file:)/.test(live.contents.getURL()) },
    capturedAt: pane => snapshots[pane]?.capturedAt,
    capture: pane => { let live = tabs.get(pane); return live ? capturePreview(pane, live) : undefined },
  })
  let requestPreview = (tabId: string, live: LiveTab) => remotePreviewsEnabled ? previewRefresh.request(tabId) : capturePreview(tabId, live)
  let singlePaneBounds = (tabId: string, live: LiveClient, exact?: Bounds) => {
    // Popup and session changes can reconcile before the renderer publishes the
    // selected pane. A single tiled pane fills the chrome, so its last content
    // region is a safe fallback and split-sized horizontal insets are stale.
    let candidates = exact ? [exact] : live.bounds.filter(bounds => bounds.width > 0 && bounds.height > 0)
    if (!candidates.length) return
    let left = Math.min(...candidates.map(bounds => bounds.x))
    let top = Math.min(...candidates.map(bounds => bounds.y))
    let right = Math.max(...candidates.map(bounds => bounds.x + bounds.width))
    let bottom = Math.max(...candidates.map(bounds => bounds.y + bounds.height))
    let chrome = live.chrome.getBounds()
    let rightInset = chrome.width - right
    let staleHorizontal = left < 0 || left > 8 || rightInset < 0 || rightInset > 8
    let leftInset = staleHorizontal ? 1 : Math.round(left)
    if (staleHorizontal) rightInset = 1
    return { paneId: tabId, x: leftInset, y: Math.round(top), width: Math.max(1, chrome.width - leftInset - Math.round(rightInset)), height: Math.max(1, Math.round(bottom - top)) }
  }
  let reconcile = () => {
    if (shuttingDown) return
    previewCache.reconcile(previewOwners())
    let liveIds = new Set(walkPanes(model).map(({ pane }) => pane.id))
    for (let tabId of new Set([...tabs.keys(), ...remotePages.keys()])) if (!liveIds.has(tabId)) disposeTab(tabId)
    for (let tabId of Object.keys(favicons)) if (!liveIds.has(tabId)) delete favicons[tabId]
    for (let tabId of deferredTabs) if (!liveIds.has(tabId)) deferredTabs.delete(tabId)
    for (let tabId of deferredLinkLoads.keys()) if (!liveIds.has(tabId)) deferredLinkLoads.delete(tabId)
    for (let tabId of motionPanes) if (!liveIds.has(tabId)) motionPanes.delete(tabId)
    for (let tabId of idleUnloaded) if (!liveIds.has(tabId)) { idleUnloaded.delete(tabId); idleHistory.delete(tabId) }
    for (let tabId of lastPaneVisit.keys()) if (!liveIds.has(tabId)) lastPaneVisit.delete(tabId)
    let selected = new Set(model.clients.filter(client => clients.has(client.id)).flatMap(client => visiblePaneIds(client).map(paneId => paneById(model, paneId).pane.id)))
    let visibleSelected = new Set(model.clients.filter(client => { let owner = clients.get(client.id); return owner && owner.window.isVisible() && !owner.window.isMinimized() }).flatMap(client => visiblePaneIds(client).map(paneId => paneById(model, paneId).pane.id)))
    let remoteMedia = new Set<string>()
    for (let [clientId, workspace] of remoteWorkspaces) {
      let client = model.clients.find(client => client.id === clientId && client.sessionId === workspace.sessionId)
      if (!client) continue
      if (client.paneId && workspace.visited[0] !== client.paneId) { workspace.visited = [client.paneId, ...workspace.visited.filter(id => id !== client.paneId)]; workspace.blocked.delete(client.paneId) }
      let visible = visiblePaneIds(client).filter(id => visibleSelected.has(id))
      let order = [...new Set([...workspace.visited, ...visible])].filter(id => visible.includes(id) && !workspace.blocked.has(id)).slice(0, 2)
      for (let pane of order) remoteMedia.add(pane)
    }
    for (let { pane, session } of walkPanes(model)) if (session.remote) {
      let remote = remotePages.get(pane.id)
      if (remote?.view) remote.view.preview = !remoteMedia.has(pane.id)
      if (tabs.has(pane.id) && !remoteMedia.has(pane.id)) disposeTab(pane.id)
    }
    for (let tabId of liveIds) if (!accountBlocked(paneConnectionId(tabById(model, tabId).pane)) && (!tabById(model, tabId).session.remote || remoteMedia.has(tabId)) && !tabs.has(tabId) && (!deferredTabs.has(tabId) || selected.has(tabId)) && (!idleUnloaded.has(tabId) || visibleSelected.has(tabId))) { deferredTabs.delete(tabId); idleUnloaded.delete(tabId); createLiveTab(tabId) }
    for (let tabId of previouslyVisibleTabs) if (liveIds.has(tabId) && !visibleSelected.has(tabId)) { lastTabUse.set(tabId, Date.now()); lastPaneVisit.set(tabId, Date.now()) }
    for (let tabId of visibleSelected) { lastTabUse.set(tabId, Date.now()); lastPaneVisit.set(tabId, Date.now()) }
    previouslyVisibleTabs = visibleSelected
    schedulePageLimit()
    for (let candidate of model.clients) { let live = clients.get(candidate.id); if (live) prepareFloats(candidate, live) }
    let client = model.clients.find(client => client.id === focusedClientId)
    let owner = client && !overlays.has(client.id) ? clients.get(client.id) : undefined
    let viewers = new Map<string, { id: string; live: LiveClient; bounds: Bounds }[]>()
    for (let candidate of model.clients) {
      let live = clients.get(candidate.id)
      if (!live || !live.window.isVisible() || live.window.isMinimized() || (overlays.has(candidate.id) && !keepsPages(candidate.id))) continue
      let paneIds = visiblePaneIds(candidate)
      for (let paneId of paneIds) {
        let tabId = paneById(model, paneId).pane.id
        let floatingBounds = floatBounds(candidate, paneId)
        let reported = live.bounds.find(bounds => bounds.paneId === tabId)
        let bounds = floatingBounds ?? reported
        if (!fixedViewport(tabId) && !floatingBounds && paneIds.length === 1 && !paneById(model, tabId).pane.device) bounds = singlePaneBounds(tabId, live, bounds)
        // A remounted device frame has no screen size until its layout effect runs.
        if (!bounds || bounds.width <= 0 || bounds.height <= 0) continue
        let entries = viewers.get(tabId) ?? []
        entries.push({ id: candidate.id, live, bounds }); viewers.set(tabId, entries)
      }
    }
    let capturedViewport = false
    for (let [tabId, live] of tabs) {
      let candidates = viewers.get(tabId) ?? []
      // Focus chooses between competing viewers; losing focus alone keeps the
      // native page in its current visible window, including other sessions.
      let viewer = candidates.find(candidate => candidate.id === focusedClientId)
        ?? candidates.find(candidate => candidate.live.window === live.parent)
        ?? candidates[0]
      let bounds = viewer?.bounds
      // The first navigation needs a native focus target before its URL commits.
      let target = viewer && !crashes[tabId] && (tabById(model, tabId).tab.url !== 'about:blank' || live.pendingNavigation) ? viewer.live.window : parkHost(tabById(model, tabId).pane.profileId)
      // A chooser can open after selection changes. Hide its page in the client
      // until the sheet closes so Electron cannot attach it to a parking host.
      let retainPickerOwner = process.platform === 'darwin' && target !== viewer?.live.window && !live.parent.isDestroyed() && filePickers.keepsOwner(tabId, live.parent.id) && [...clients.values()].some(client => client.window === live.parent)
      if (retainPickerOwner) target = live.parent
      if (live.parent !== target && [...clients.values()].some(client => client.window === live.parent)) requestPreview(tabId, live)
      if (live.disposed) continue
      moveView(live, target)
      live.view.setVisible(!retainPickerOwner)
      live.inputLock?.refresh()
      live.camera?.setVisible(!retainPickerOwner)
      let { session, window, pane } = tabById(model, tabId)
      if (window.lockedViewports && !window.lockedViewports[tabId] && bounds && !pane.fingerprint) {
        let size = pane.device ? fittedDeviceBounds(bounds, pane.device) : bounds
        window.lockedViewports[tabId] = { width: Math.max(1, Math.round(size.width)), height: Math.max(1, Math.round(size.height)) }
        capturedViewport = true
      }
      let lockedSize = lockedViewport(tabId)
      let fixedSize = lockedSize ? scaledViewportSize(lockedSize, pane.zoom || 1) : fixedViewport(tabId)
      if (lockedSize) {
        let emulation = JSON.stringify([lockedSize.width, lockedSize.height, pane.zoom || 1, pane.device])
        if (live.viewportEmulation !== emulation) {
          live.contents.setZoomFactor(1)
          live.viewportEmulation = emulation
          if (!pane.device) void live.ready.then(() => {
            if (isLiveTabOpen(live) && live.viewportEmulation === emulation) return applyLockedViewportMetrics(live.contents, lockedSize, pane.zoom || 1)
          }).catch(error => {
            if (!isLiveTabOpen(live) || live.viewportEmulation !== emulation) return
            live.viewportEmulation = undefined; reportError(error)
          })
        }
      } else if (live.viewportEmulation) {
        live.viewportEmulation = undefined; live.deviceScale = undefined
        if (!pane.device && live.contents.debugger.isAttached()) void live.contents.debugger.sendCommand('Emulation.clearDeviceMetricsOverride').catch(reportError)
        live.contents.setZoomFactor(pane.zoom || 1)
      }
      if (!fixedSize) removeRemoteFrame(live)
      // Remote viewer contents belong to the app session, outside profile extensions.
      if (!remotePages.get(tabId)?.attach) extensions.track(session.private ? `private:${session.id}:${paneConnectionId(pane)}` : paneConnectionId(pane), live.contents, live.parent, client?.paneId === pane.id && pane.id === tabId)
      if (target === viewer?.live.window && bounds) {
        let persona = fixedSize ? undefined : pane.device
        let fitted = persona ? fittedDeviceBounds(bounds, persona) : { x: Math.round(bounds.x), y: Math.round(bounds.y), width: Math.max(1, Math.round(bounds.width)), height: Math.max(1, Math.round(bounds.height)), scale: undefined }
        if (!fixedSize) live.view.setBounds({ x: fitted.x, y: fitted.y, width: fitted.width, height: fitted.height })
        let shape = persona ? deviceScreenShape(persona, fitted) : undefined
        live.view.setBorderRadius(shape ? Math.round(shape.radius) : fixedSize ? 0 : pageRadius(viewer.id, tabId))
        if (shape) {
          if (!live.camera) {
            live.camera = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
            void live.camera.webContents.loadURL('about:blank').catch(reportError)
            live.camera.setBackgroundColor('#080808')
            live.parent.contentView.addChildView(live.camera)
          }
          let camera = shape.camera
          live.camera.setBounds({ x: fitted.x + Math.round(camera.x), y: fitted.y + Math.round(camera.y), width: Math.max(1, Math.round(camera.width)), height: Math.max(1, Math.round(camera.height)) })
          live.camera.setBorderRadius(Math.round(Math.min(camera.width, camera.height) / 2))
        }
        if (!shape && live.camera) {
          live.parent.contentView.removeChildView(live.camera)
          live.camera.webContents.close()
          live.camera = undefined
        }
        let deviceScale = fixedSize && pane.device ? fittedDeviceBounds({ x: 0, y: 0, ...(lockedSize ?? fixedSize) }, pane.device).scale! * (lockedSize ? pane.zoom || 1 : 1) : fitted.scale
        if (pane.device && live.deviceScale !== deviceScale) {
          live.deviceScale = deviceScale
          void live.ready.then(() => {
            if (!live.disposed && live.deviceScale === deviceScale) return applyDeviceMetrics(live.contents, pane.device!, deviceScale)
          }).catch(error => {
            if (live.disposed || live.deviceScale !== deviceScale) return
            live.deviceScale = undefined
            reportError(error)
          })
        }
      }
      if (fixedSize) {
        let area = target === viewer?.live.window && bounds ? bounds : { x: 0, y: 0, ...fixedSize }
        let width = Math.max(1, Math.round(area.width)), height = Math.max(1, Math.round(area.height))
        if (!live.remoteFrame) {
          let focused = live.contents.isFocused()
          live.remoteFrame = new View()
          // A backing layer is required for Electron to mask native child layers.
          live.remoteFrame.setBackgroundBlur(0)
          live.parent.contentView.removeChildView(live.view)
          live.remoteFrame.addChildView(live.view)
          live.parent.contentView.addChildView(live.remoteFrame)
          if (focused && live.parent.isFocused()) live.contents.focus()
        }
        let x = viewportPanMetrics(fixedSize.width, width), y = viewportPanMetrics(fixedSize.height, height)
        let scrollX = Math.min(Math.max(x.min, bounds?.scrollX ?? 0), x.max)
        let scrollY = Math.min(Math.max(y.min, bounds?.scrollY ?? 0), y.max)
        live.remoteFrame.setBorderRadius(Math.max(1, viewer && target === viewer.live.window ? pageRadius(viewer.id, tabId) : 0))
        live.remoteFrame.setBounds({ x: Math.round(area.x), y: Math.round(area.y), width, height })
        live.view.setBounds({ x: x.center - Math.round(scrollX), y: y.center - Math.round(scrollY), width: fixedSize.width, height: fixedSize.height })
      }
      live.inputLock?.refresh()
      void live.pagePan?.refresh()
      void live.shieldPan?.refresh()

    }
    if (capturedViewport) save()
    for (let candidate of model.clients) {
      let live = clients.get(candidate.id)
      if (!live) continue
      if (live.pendingPageFocus && live.pendingPageFocus !== candidate.paneId) live.pendingPageFocus = undefined
      if (!keepsPages(candidate.id) && raisedOverlayChrome.delete(candidate.id)) {
        live.chrome.setBackgroundColor('#111318'); live.window.contentView.addChildView(live.chrome, 0)
      }
      refreshPluginOverlay(candidate.id, live)
      if (overlays.has(candidate.id) && !keepsPages(candidate.id)) continue
      let window = model.sessions.flatMap(session => session.windows).find(window => window.id === candidate.windowId)
      let ordered: View[] = []
      let appendPane = (paneId: string) => {
        let page = tabs.get(paneId)
        if (page?.parent === live.window) {
          ordered.push(pageRoot(page))
          if (page.inputLock?.view) ordered.push(page.inputLock.view)
          if (page.camera) ordered.push(page.camera)
        }
        let overlay = live.pluginOverlays.get(paneId)
        if (overlay?.getVisible()) ordered.push(overlay)
      }
      for (let paneId of visiblePaneIds(candidate)) if (!live.floats.has(paneId)) appendPane(paneId)
      for (let placement of candidate.zoomedPaneId ? [] : window?.floating ?? []) {
        let frame = live.floats.get(placement.paneId)
        if (frame) ordered.push(frame)
        appendPane(placement.paneId)
      }
      if (keepsPages(candidate.id)) {
        raisedOverlayChrome.add(candidate.id); live.chrome.setBackgroundColor('#00000000'); ordered.push(live.chrome)
      }
      if (live.tabTooltip.getVisible()) ordered.push(live.tabTooltip)
      let current = live.window.contentView.children.filter(view => ordered.includes(view))
      if (ordered.some((view, index) => current[index] !== view)) for (let view of ordered) live.window.contentView.addChildView(view)
      if (keepsPages(candidate.id) && live.window.isFocused()) live.chrome.webContents.focus()
    }
    if (pointerTarget) {
      let cursor = screen.getCursorScreenPoint()
      if (!client || client.id !== pointerTarget.clientId || client.paneId !== pointerTarget.paneId || Date.now() > pointerTarget.expires || cursor.x !== pointerTarget.origin.x || cursor.y !== pointerTarget.origin.y) pointerTarget = undefined
      else if (owner?.window.isFocused()) {
        let pane = paneById(model, client.paneId).pane
        let bounds = floatBounds(client, pane.id) ?? owner.bounds.find(bounds => bounds.paneId === pane.id)
        // A zoomed pane's new content bounds arrive from the renderer after selection.
        if (bounds && bounds.width > 0 && bounds.height > 0) {
          pointerTarget = undefined
          let live = tabs.get(pane.id)
          if (live?.parent === owner.window) live.contents.focus()
          let content = owner.window.getContentBounds()
          try { movePointer({ x: Math.round(content.x + bounds.x + bounds.width / 2), y: Math.round(content.y + bounds.y + bounds.height / 2) }) }
          catch (error) { reportError(error) }
        }
      }
    }
    if (permissionFocusTarget) {
      // A split pane's bounds arrive after the permission UI selects its window.
      if (!client || client.id !== permissionFocusTarget.clientId || client.paneId !== permissionFocusTarget.paneId || !clients.get(client.id)?.window.isFocused()) permissionFocusTarget = undefined
      else if (owner) {
        let page = tabs.get(permissionFocusTarget.paneId)
        if (page?.parent === owner.window) { permissionFocusTarget = undefined; page.contents.focus() }
      }
    }
    // A split can receive its first layout bounds after the selection changes.
    if (owner?.pendingPageFocus && owner.window.isFocused()) {
      let page = tabs.get(owner.pendingPageFocus)
      if (page?.parent === owner.window) { owner.pendingPageFocus = undefined; page.contents.focus() }
      else if (owner.pageFocused) owner.chrome.webContents.focus()
    }
    for (let live of tabs.values()) if (live.remoteFrame && !live.disposed && !live.contents.isDestroyed()) clipViewportInput(live.contents, live.parent, live.remoteFrame.getBounds(), live.view.getBounds())
    publish()
  }
  let scheduleVisuals = () => {
    if (!visualScheduled) {
      visualScheduled = true
      visualQueue = Promise.resolve().then(() => { visualScheduled = false; reconcile() }).catch(reportError)
    }
    return visualQueue
  }
  let repairClients = () => repairClientSelections(model)
  let menuRemote = false
  let updateRemoteMenu = () => {
    let remote = model.sessions.some(session => session.id === model.clients.find(client => client.id === focusedClientId)?.sessionId && session.remote)
    if (remote !== menuRemote) { menuRemote = remote; refreshMenu() }
  }
  let changed = () => {
    updateRemoteMenu()
    clickMode.cancel(); doubleTap.reset(); repairClients()
    for (let session of [...model.sessions]) if (session.ephemeral && !model.clients.some(client => client.sessionId === session.id)) removeSession(model, session)
    for (let [clientId, workspace] of remoteWorkspaces) if (!model.clients.some(client => client.id === clientId) || workspace.sessionId && !model.sessions.some(session => session.id === workspace.sessionId)) { remoteWorkspaces.delete(clientId); workspace.metadata.webContents.close({ waitForBeforeUnload: false }) }
    save(); void scheduleVisuals()
  }
  let disconnectRemoteWorkspace = (clientId: string) => {
    let workspace = remoteWorkspaces.get(clientId)
    if (!workspace) return
    remoteWorkspaces.delete(clientId)
    let session = model.sessions.find(session => session.id === workspace.sessionId)
    if (session) removeSession(model, session)
    workspace.metadata.webContents.close({ waitForBeforeUnload: false })
    changed()
  }
  let openRemoteWorkspace = async (clientId: string, page: RemotePage) => {
    let client = resolve(model.clients, clientId, 'Client')
    let existing = remoteWorkspaces.get(clientId)
    if (existing?.page.key === page.key && existing.page.view?.generation === page.view?.generation && existing.sessionId) {
      let pane = page.view?.pane && remoteWorkspaceId(clientId, 'pane', page.view.pane)
      if (pane) await execute({ method: 'select-pane', args: { client: clientId, pane } }, clientId)
      return
    }
    disconnectRemoteWorkspace(clientId)
    let local = resolve(model.sessions, client.sessionId, 'Session')
    let requestedPane = page.view?.pane
    let metadata = new WebContentsView({ webPreferences: { ...remoteWebPreferences, preload: path.join(import.meta.dirname, '../preload/remote-client.cjs') } })
    let workspace = { page, metadata, profileId: local.defaultProfileId, sessionId: undefined as string | undefined, visited: [] as string[], blocked: new Set<string>(), previewAt: 0, fetching: false }
    remoteWorkspaces.set(clientId, workspace)
    let initialized = false, timer: ReturnType<typeof setTimeout>
    let ready = new Promise<void>((resolveReady, reject) => {
      timer = setTimeout(() => { if (remoteWorkspaces.get(clientId) === workspace) disconnectRemoteWorkspace(clientId); reject(new Error('Remote session connection timed out')) }, 25000)
      metadata.webContents.once('destroyed', () => { clearTimeout(timer); if (!initialized) reject(new Error('Remote session closed')) })
      page.attach!(metadata.webContents, async () => { clearTimeout(timer); if (remoteWorkspaces.get(clientId) === workspace) disconnectRemoteWorkspace(clientId); if (!initialized) reject(new Error('Remote session closed')) }, update => {
        if (remoteWorkspaces.get(clientId) !== workspace) return
        page.view = { ...page.view!, ...update }
        if (!update.workspace) {
          for (let [id, remote] of remotePages) if (id.startsWith(`remote:${clientId}:pane:`) && remote.view) remote.view = { ...remote.view, controlling: update.controlling, occupied: update.occupied, connected: update.connected }
          if (!initialized && update.error) { clearTimeout(timer); disconnectRemoteWorkspace(clientId); reject(new Error(update.error)) }
          publish(); return
        }
        let snapshot = update.workspace
        if (snapshot.session.id !== page.view.sessionId || !snapshot.session.windows.length) return
        let source = { clientId, hostId: page.view.hostId, sessionId: page.view.sessionId, generation: page.view.generation ?? '' }
        let projection = projectRemoteWorkspace(snapshot, source, workspace.profileId)
        let index = model.sessions.findIndex(session => session.id === workspace.sessionId)
        if (index < 0) model.sessions.push(projection); else model.sessions[index] = projection
        workspace.sessionId = projection.id
        let panes = new Set(projection.windows.flatMap(window => window.panes.map(pane => pane.id)))
        for (let id of remotePages.keys()) if (id.startsWith(`remote:${clientId}:pane:`) && !panes.has(id)) remotePages.delete(id)
        for (let window of snapshot.session.windows) for (let pane of window.panes) {
          let id = remoteWorkspaceId(clientId, 'pane', pane.id)
          let existing = remotePages.get(id)
          let view = { ...page.view, workspace: undefined, pane: pane.id, preview: existing?.view?.preview ?? true, profileName: snapshot.profiles.find(profile => profile.id === pane.profileId)?.name, error: existing?.view?.error }
          if (existing) existing.view = view
          else remotePages.set(id, { key: `${page.key}:${pane.id}`, title: pane.title, view, attach: (contents, close, update) => page.attach!(contents, close, update, pane.id) })
        }
        if (!initialized) {
          let initialPane = requestedPane && panes.has(remoteWorkspaceId(clientId, 'pane', requestedPane)) ? requestedPane : snapshot.selection?.paneId
          let pane = initialPane && remoteWorkspaceId(clientId, 'pane', initialPane)
          let window = projection.windows.find(window => window.panes.some(item => item.id === pane)) ?? projection.windows[0]
          client.sessionId = projection.id; client.windowId = window.id; client.paneId = pane && window.panes.some(item => item.id === pane) ? pane : window.panes[0].id
          client.zoomedPaneId = snapshot.selection?.zoomedPaneId === initialPane ? pane || null : null
          initialized = true; clearTimeout(timer); resolveReady()
        }
        if (page.previews && !workspace.fetching && Date.now() - workspace.previewAt >= 15000) {
          workspace.previewAt = Date.now(); workspace.fetching = true
          void page.previews().then(images => {
            if (remoteWorkspaces.get(clientId) !== workspace) return
            for (let [pane, image] of Object.entries(images)) snapshots[remoteWorkspaceId(clientId, 'pane', pane)] = image
            publish()
          }).catch(() => undefined).finally(() => { workspace.fetching = false })
        }
        changed()
      })
    })
    metadata.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    metadata.webContents.on('will-navigate', event => event.preventDefault())
    let load = process.env.ELECTRON_RENDERER_URL ? metadata.webContents.loadURL(new URL('remote-client.html', process.env.ELECTRON_RENDERER_URL).href) : metadata.webContents.loadFile(path.join(import.meta.dirname, '../renderer/remote-client.html'))
    try { await Promise.all([load, ready]) } catch (error) { clearTimeout(timer!); if (remoteWorkspaces.get(clientId) === workspace) disconnectRemoteWorkspace(clientId); throw error }
  }
  let openRemotePage = async (clientId: string, page: RemotePage) => {
    if (page.workspace && page.view && page.attach) return openRemoteWorkspace(clientId, page)
    let client = resolve(model.clients, clientId, 'Client')
    let workspace = resolve(model.sessions, client.sessionId, 'Session')
    let profileId = workspace.windows.flatMap(window => window.panes).find(pane => pane.id === client.paneId)?.profileId ?? workspace.defaultProfileId
    let session = model.sessions.find(session => session.ephemeral && session.name === 'remote')
    if (!session) {
      session = newSession('remote', profileId, false, model)
      session.ephemeral = true
      session.windows = []
      model.sessions.push(session)
    }
    let window = session.windows.find(window => window.panes.some(pane => remotePages.get(pane.id)?.key === page.key))
    let reused = !!window
    if (!window) {
      window = newWindow(page.title, profileId, false, model)
      let pane = window.panes[0]
      pane.title = page.title
      pane.url = page.url ? normalizeUrl(page.url, searchAppForSession(session)) : 'bmux:remote'
      remotePages.set(pane.id, page)
      session.windows.push(window)
    }
    client.sessionId = session.id; client.windowId = window.id; client.paneId = window.panes[0].id; client.zoomedPaneId = null
    changed(); await visualQueue
    if (reused && page.view?.pane) tabs.get(client.paneId)?.contents.send('remote-client-action', { type: 'switch', pane: page.view.pane } satisfies RemoteViewAction)
  }
  let openExternalLink = async (clientId: string, url: string) => {
    disconnectRemoteWorkspace(clientId)
    let client = resolve(model.clients, clientId, 'Client')
    let target = latestLocalSession(model, client)
    if (!target) { target = newSession('main', model.profiles[0].id, false, model); model.sessions.push(target) }
    reclaimDesktopControl(target.id)
    if (client.sessionId !== target.id) await execute({ method: 'switch-client', args: { client: clientId, session: target.id } }, clientId)
    return execute({ method: 'new-window', args: { client: clientId, session: target.id, url } }, clientId)
  }
  let closeTabsBeforeRemoval = async (tabIds: string[]) => {
    for (let tabId of tabIds) {
      if (!await closeLiveTab(tabId)) return false
    }
    return true
  }
  let createClient = async (sessionId: string, restored?: Client, activate = true, windowId?: string) => {
    let trace = (stage: string) => { if (process.env.BMUX_TRACE_CLIENT_STARTUP === '1') console.error(`bmux client startup: ${stage}`) }
    trace('creating window')
    let session = resolve(model.sessions, sessionId, 'Session')
    if (session.remote) throw new Error('Switch to Local to open another client')
    let selectedWindow = session.windows.find(window => window.id === windowId) ?? session.windows[0]
    let client: Client = restored ?? { id: id('client'), sessionId, windowId: selectedWindow.id, paneId: selectedWindow.panes[0]?.id ?? null, width: 1280, height: 850 }
    if (!restored) model.clients.push(client)
    repairClients()
    let window = new BaseWindow({ title: process.env.BMUX_DEBUG === '1' || process.env.BROWMUX_DEBUG === '1' ? 'bmux Debug' : 'bmux', width: client.width, height: client.height, minWidth: 640, minHeight: 400, show: false, backgroundColor: '#111318', titleBarStyle: 'hidden' })
    filePickers.watchWindow(window)
    if (process.platform === 'darwin') window.setWindowButtonVisibility(false)
    let chrome = new WebContentsView({ webPreferences: { preload: path.join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false } })
    window.contentView.addChildView(chrome)
    let linkPreview = new WebContentsView({ webPreferences: { preload: path.join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false } })
    linkPreview.setVisible(false); linkPreview.setBorderRadius(POPUP_RADIUS)
    window.contentView.addChildView(linkPreview)
    let tabTooltip = new WebContentsView({ webPreferences: { preload: path.join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false } })
    tabTooltip.setVisible(false); tabTooltip.setBorderRadius(POPUP_RADIUS)
    window.contentView.addChildView(tabTooltip)
    if (process.env.BMUX_TRACE_CLIENT_STARTUP === '1') for (let [name, view] of [['chrome', chrome], ['link preview', linkPreview], ['tab tooltip', tabTooltip]] as const) {
      view.webContents.on('did-finish-load', () => trace(`${name} loaded`))
      view.webContents.on('render-process-gone', (_event, details) => trace(`${name} renderer ${details.reason}`))
    }
    let resizeChrome = () => { tabTooltip.setVisible(false); clickMode.cancelClient(client.id); let bounds = window.getContentBounds(); chrome.setBounds({ x: 0, y: 0, width: bounds.width, height: bounds.height }); client.width = bounds.width; client.height = bounds.height; save(); void scheduleVisuals() }
    let owner: LiveClient = { pluginOverlays: new Map(), window, chrome, floats: new Map(), floatingBounds: new Map(), linkPreview, tabTooltip, linkUrl: '', dismissedPermissions: new Set(), bounds: [], pageFocused: false }
    clients.set(client.id, owner)
    chrome.webContents.on('focus', () => { owner.pageFocused = false })
    resizeChrome()
    window.on('resize', resizeChrome)
    window.on('focus', () => {
      if (shuttingDown) return
      for (let profileId of Object.keys(profileProxyFailures)) void proxyRecovery.retry(profileId)
      proxyNavigationRecovery.retry()
      focusedClientId = client.id
      updateRemoteMenu()
      model.lastFocusedClientId = client.id
      resizeChrome()
      reclaimDesktopControl(client.sessionId)
      void scheduleVisuals().then(() => {
        // Reattaching views after a blur can leave AppKit with no web first responder.
        if (window.isDestroyed() || !window.isFocused()) return
        if (webContents.getFocusedWebContents()) return
        let live = client.paneId ? tabs.get(paneById(model, client.paneId).pane.id) : undefined
        if (owner.pageFocused && live?.parent === window) live.contents.focus()
        else chrome.webContents.focus()
      }).catch(reportError)
    })
    window.on('show', () => { void scheduleVisuals() })
    window.on('hide', () => { void scheduleVisuals() })
    window.on('minimize', () => { void scheduleVisuals() })
    window.on('restore', () => { void scheduleVisuals() })
    window.on('blur', () => {
      tabTooltip.setVisible(false); clickMode.cancelClient(client.id); doubleTap.reset()
      if (pendingFollowUp?.clientId === client.id) pendingFollowUp = undefined
      if (focusedClientId === client.id) { focusedClientId = null; pointerTarget = undefined; permissionFocusTarget = undefined; void scheduleVisuals() }
    })
    window.on('close', () => {
      // Move browser views out before destroying the client so their native hosts survive.
      for (let [tabId, live] of tabs) if (live.parent === window) moveView(live, parkHost(tabById(model, tabId).pane.profileId))
    })
    window.on('closed', () => {
      if (pendingFollowUp?.clientId === client.id) pendingFollowUp = undefined
      dialogPrompts.get(client.id)?.cancel()
      pageOverlays.delete(client.id); raisedOverlayChrome.delete(client.id)
      clients.delete(client.id)
      if (!chrome.webContents.isDestroyed()) chrome.webContents.close()
      if (!linkPreview.webContents.isDestroyed()) linkPreview.webContents.close()
      if (!tabTooltip.webContents.isDestroyed()) tabTooltip.webContents.close()
      for (let view of owner.pluginOverlays.values()) if (!view.webContents.isDestroyed()) view.webContents.close()
      for (let frame of owner.floats.values()) if (!frame.webContents.isDestroyed()) frame.webContents.close()
      if (focusedClientId === client.id) focusedClientId = null
      if (!shuttingDown) { model.clients = model.clients.filter(item => item.id !== client.id); changed(); if (!clients.size) app.dock?.hide() }
    })
    installKeys(chrome.webContents)
    linkPreview.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    linkPreview.webContents.on('will-navigate', event => event.preventDefault())
    tabTooltip.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    tabTooltip.webContents.on('will-navigate', event => event.preventDefault())
    chrome.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    chrome.webContents.on('will-navigate', event => event.preventDefault())
    trace('loading renderers')
    if (process.env.ELECTRON_RENDERER_URL) await Promise.all([chrome.webContents.loadURL(process.env.ELECTRON_RENDERER_URL), linkPreview.webContents.loadURL(process.env.ELECTRON_RENDERER_URL + '#link-preview'), tabTooltip.webContents.loadURL(process.env.ELECTRON_RENDERER_URL + '#tab-tooltip')])
    else await Promise.all([chrome.webContents.loadFile(path.join(import.meta.dirname, '../renderer/index.html')), linkPreview.webContents.loadFile(path.join(import.meta.dirname, '../renderer/index.html'), { hash: 'link-preview' }), tabTooltip.webContents.loadFile(path.join(import.meta.dirname, '../renderer/index.html'), { hash: 'tab-tooltip' })])
    if (activate) { trace('showing dock'); await app.dock?.show(); trace('showing window'); app.focus({ steal: true }); window.show(); await focusWindow(window); chrome.webContents.focus() }
    else window.showInactive()
    trace('window ready')
    save()
    return client
  }
  let sourceClient = (contentsId: number) => [...clients].find(([, live]) => (live.chrome.webContents.id === contentsId || [...live.pluginOverlays.values()].some(view => view.webContents.id === contentsId) || [...live.floats.values()].some(frame => frame.webContents.id === contentsId)))?.[0]
  let inspectAutomationPage = async (tabId: string, recover = false) => {
    // Inspect the current document without awaiting a navigation that this command
    // may need to interrupt. A crashed renderer has no document to inspect.
    let previous = tabs.get(tabId)
    if (previous && !previous.contents.isDestroyed() && previous.contents.isCrashed()) {
      if (recover) return { url: previous.contents.getURL() || tabById(model, tabId).tab.url }
      throw new Error('Page process crashed; reload to recover before automating')
    }
    let live = await ensureLiveTab(tabId, !recover)
    let url = live.contents.getURL() || tabById(model, tabId).tab.url
    if (live.contents.isCrashed()) {
      if (recover) return { url }
      throw new Error('Page process crashed; reload to recover before automating')
    }
    let debuggerApi = live.contents.debugger
    if (!debuggerApi.isAttached()) debuggerApi.attach('1.3')
    let result = await debuggerApi.sendCommand('Runtime.evaluate', { expression: `({ warning: ${automationWarningScript}, ready: document.readyState === 'complete' && !!document.body?.innerText.trim() })`, returnByValue: true, timeout: 2000 })
    if (result.exceptionDetails) throw new Error('Could not inspect page for automation warnings')
    let page = result.result.value as { warning?: AutomationWarning; ready: boolean }
    return { url: live.contents.getURL() || url, warning: page.warning, ready: page.ready }
  }
  let recheckHumanWarning = async (pane: Pane, live: LiveTab) => {
    let current = () => !shuttingDown && currentPane(pane.id) === pane && tabs.get(pane.id) === live && !live.disposed && !live.contents.isDestroyed() && !live.contents.isCrashed() && !loading[pane.id] && !live.pendingUrl && pane.lastUsedBy === 'human' && !activeAgents.get(pane.id)?.pending && !automatedNavigations.has(pane.id) && !automatedContents.has(live.contents.id)
    if (!current()) return
    let site = (url: string) => automationWebsiteHost(url)?.replace(/^www\./, '')
    let url = live.contents.getURL(), document = documents.get(pane.id)
    let warnings = () => (automationSafety?.status().profiles ?? []).filter(usage => usage.profileId === pane.profileId && usage.warning && site(`https://${usage.warningHost}`) === site(url))
    let episodes = warnings().map(warningEpisode)
    if (!episodes.length) return
    let page = await inspectAutomationPage(pane.id)
    if (!page.ready || page.warning || !current() || live.contents.getURL() !== url || documents.get(pane.id) !== document || warnings().some(usage => !episodes.includes(warningEpisode(usage)))) return
    automationSafety?.resume(pane.profileId, page)
    for (let request of attention.active().filter(request => episodes.includes(request.episode))) {
      if (request.status === 'pending') attention.resolve(request.pane, request.episode)
    }
    publish()
  }
  let guardAutomation = async (context: PluginContext, targetUrl?: string, pace = true, recover = false) => {
    if (humanInput.getStore() || !context.profileId || !context.paneId) return
    assertAgentTarget(context.paneId)
    attention.assert(context.paneId)
    let { pane, session } = paneById(model, context.paneId)
    let destination = targetUrl ? normalizeUrl(targetUrl, searchAppForSession(session)) : undefined
    let command = pluginCommand.getStore(), urls = [tabs.get(pane.id)?.contents.getURL() || tabById(model, pane.id).tab.url, ...(destination ? [destination] : [])]
    websiteLocks.assertAvailable(context.profileId, urls, command?.runId)
    if (command?.pacing === 'plugin' && command.runId) websiteLocks.claim(context.profileId, urls, command.runId)
    let actor = { paneId: context.paneId, ...agentInfo(pane) }
    updateAgentInfo(actor, { agentId: context.agentId ?? pane.agentId })
    let inspect = () => {
      if (currentPane(pane.id) !== pane) throw new Error(`Pane '${pane.id}' was closed or replaced`)
      return inspectAutomationPage(pane.id, recover)
    }
    await automationSafety?.before(context.profileId, inspect, destination, pace && command?.pacing !== 'plugin', actor, !destination)
    if (currentPane(pane.id) !== pane) throw new Error(`Pane '${pane.id}' was closed or replaced`)
    attention.assert(context.paneId)
    touchAgent(actor, pane)
  }
  let setBounds = (contentsId: number, bounds: Bounds[]) => {
    let clientId = sourceClient(contentsId)
    if (!clientId || !Array.isArray(bounds)) return
    let valid = bounds.filter(bound => ['x', 'y', 'width', 'height'].every(key => Number.isFinite(bound[key as keyof Bounds]))).map(bound => ({ ...bound, scrollX: Number.isFinite(bound.scrollX) ? bound.scrollX! : 0, scrollY: Number.isFinite(bound.scrollY) ? bound.scrollY! : 0 }))
    let live = clients.get(clientId)!
    if (live.chrome.webContents.id === contentsId) live.bounds = valid
    else {
      let paneId = [...live.floats].find(([, frame]) => frame.webContents.id === contentsId)![0]
      let bound = valid.find(bound => bound.paneId === paneId)
      if (bound) live.floatingBounds.set(paneId, bound)
      else live.floatingBounds.delete(paneId)
    }
    void scheduleVisuals()
  }

  let execute = async (command: Command, sourceClientId?: string): Promise<unknown> => {
    if (command.inputSource !== undefined) throw new Error('Human input is available through the local control socket')
    if (sourceClientId && model.clients.find(client => client.id === sourceClientId)?.readOnly && !['switch-client', 'command-line', 'detach-client', 'activate-client', 'focus-page'].includes(command.method)) throw new Error('Client is read-only; use switchc -r to enable input')
    let creation = ['new-window', 'new-pane', 'split-window', 'tab.create'].includes(command.method)
    if (isAutomationCommand(sourceClientId) && (agentCommands.has(command.method) || command.method === 'automation.acquire' || creation)) {
      let required = !creation || command.args?.url !== undefined
      let actor = agentRegistry.resolve(command.args ?? {}, configuration?.automation.agents ?? DEFAULT_AGENTS, required && !pluginActor.getStore())
      command = { ...command, args: { ...command.args, ...actor } }
    }
    if (agentCommands.has(command.method) || command.method === 'automation.acquire' || command.method === 'browser.set') {
      let args = command.args ?? {}, target = args.pane ?? args.tab ?? args.window
      if (target !== undefined) {
        let { pane } = resolvePaneTarget({ model, clientId: sourceClientId ?? String(args.client ?? focusedClientId ?? '') }, target)
        command = { ...command, args: { ...args, pane: pane.id, tab: pane.id } }
      }
    }
    let client = model.clients.find(client => client.id === sourceClientId)
    let previousWindow = client?.windowId, previousPane = client?.paneId
    let paneId = command.args?.pane ?? command.args?.tab
    let targetPane = !sourceClientId && typeof paneId === 'string' && agentCommands.has(command.method) ? paneById(model, paneId).pane : undefined
    if (targetPane) assertAgentTarget(targetPane.id)
    let activity = !sourceClientId && !humanInput.getStore() && command.args?.agentId && typeof paneId === 'string' && agentCommands.has(command.method) ? { paneId, ...agentInfo(command.args), lastUsed: Date.now(), pending: (activeAgents.get(paneId)?.pending ?? 0) + 1 } : undefined
    if (activity) { validateAgentInfo(activity); paneById(model, activity.paneId).pane.lastUsedBy = 'agent'; activeAgents.set(activity.paneId, activity); refreshAgentInputLock(activity.paneId); agentStatePublisher.request() }
    let finishActivity: ((outcome?: 'success' | 'error') => void) | undefined
    let actionOutcome: 'success' | 'error' = 'error'
    let result: unknown
    try {
      finishActivity = activity && targetPane ? trackActivity(targetPane.id, String(command.args?.agentId ?? targetPane.agentId ?? 'agent'), command.method, activity) : undefined
      let read = () => { if (targetPane) assertAgentTarget(targetPane.id); return perform(command, sourceClientId) }
      let automationPane = isAutomationCommand(sourceClientId) && typeof paneId === 'string' ? paneId : undefined
      let operation = () => automationPane && readsPage(command.method, command.args) ? readAutomationPage(automationPane, read) : read()
      let run = () => automationPane && agentAction(command.method, command.args) ? runAgentAction(automationPane, command.method, command.args ?? {}, operation) : operation()
      result = await (targetPane ? agentTarget.run(targetPane, run) : run())
      actionOutcome = 'success'
    } finally {
      let current = activity ? activeAgents.get(activity.paneId) : undefined
      if (current && targetPane && currentPane(targetPane.id) === targetPane) {
        current.pending = Math.max(0, current.pending - 1); current.lastUsed = Date.now()
        let pane = model.sessions.flatMap(session => session.windows.flatMap(window => window.panes)).find(pane => pane.id === current.paneId)
        if (pane && pane.agentId === current.agentId) Object.assign(current, agentInfo(pane))
        touchAgent(current, targetPane)
      }
      finishActivity?.(actionOutcome)
    }
    if (client && sourceClientId) {
      let selection = ['select-window', 'cycle-window', 'switch-client', 'select-pane', 'cycle-pane', 'select-pane-direction', 'focus-page'].includes(command.method)
      let navigation = ['navigate', 'back', 'forward', 'reload', 'hard-reload'].includes(command.method) && (command.args?.pane ?? command.args?.tab) === client.paneId
      if (selection || navigation || previousWindow !== client.windowId || previousPane !== client.paneId) recordWindowVisit(sourceClientId)
    }
    if (remoteActor.getStore() && typeof paneId === 'string' && agentCommands.has(command.method)) recordSessionActivity(paneId)
    return result
  }
  // Only the local socket dispatches this path. UI and remote commands cannot
  // opt out of their own origin checks by adding a field to their arguments.
  let executeHuman = (command: Command) => {
    let args = Object.fromEntries(Object.entries(command.args ?? {}).filter(([key]) => !AGENT_KEYS.includes(key as typeof AGENT_KEYS[number]) && key !== '_automationLease'))
    return humanInput.run(true, () => execute({ method: command.method, args }))
  }
  let perform = async ({ method, args = {} }: Command, sourceClientId?: string): Promise<unknown> => {
    if (typeof args.pane === 'string' && args.tab === undefined) args = { ...args, tab: args.pane }
    validateAgentInfo(args)
    assertAccountMutation(model, method, args)
    let sourceClient = model.clients.find(client => client.id === sourceClientId)
    let target = typeof args.pane === 'string' || typeof args.tab === 'string' ? model.sessions.find(session => session.windows.some(window => window.panes.some(pane => pane.id === (args.pane ?? args.tab))))
      : typeof args.window === 'string' ? model.sessions.find(session => session.windows.some(window => window.id === args.window))
      : typeof args.session === 'string' ? model.sessions.find(session => session.id === args.session)
      : sourceClient ? model.sessions.find(session => session.id === sourceClient.sessionId) : undefined
    if (sourceClient && (method === 'switch-client' && target && !target.remote || method === 'new-session' && args.workspace === 'local')) disconnectRemoteWorkspace(sourceClient.id)
    if (remoteWorkspaceMutation(method) && !(method === 'new-session' && args.workspace === 'local') && (target?.remote || remoteWorkspaceTargets(model, args).length || sourceClient && model.sessions.some(session => session.id === sourceClient.sessionId && session.remote))) throw new Error('This command is unavailable in remote view')
    if (target?.remote && (!sourceClientId && !['status', 'list-windows', 'list-panes'].includes(method))) throw new Error('This command is unavailable in remote view')
    if (target?.remote && sourceClientId && target.remote.clientId !== sourceClientId && !['status', 'list-windows', 'list-panes'].includes(method)) throw new Error('Select the remote session in this client first')
    if (sourceClient && model.sessions.find(session => session.id === sourceClient.sessionId)?.ephemeral && ['new-session', 'new-window', 'new-pane', 'split-window', 'tab.create'].includes(method) && args.workspace !== 'local') throw new Error('Switch to Local to create sessions, windows, or panes')
    if (target?.remote && ['select-window', 'cycle-window', 'select-pane', 'cycle-pane', 'select-pane-direction', 'toggle-pane-zoom', 'focus-page'].includes(method)) args = { ...args, client: args.client ?? sourceClientId, session: target.id }
    if (sourceClientId && typeof args.tab === 'string' && ['navigate', 'back', 'forward', 'reload', 'hard-reload', 'history.go-to'].includes(method)) {
      automatedNavigations.delete(args.tab)
      let pane = paneById(model, args.tab).pane
      pane.lastUsedBy = 'human'; pane.lastActivityAt = Date.now()
      save()
    }
    if (method === 'remote.reclaim' && sourceClientId) { if (managedSession(resolve(model.clients, sourceClientId, 'Client').sessionId)) throw new Error('ACCOUNT_CONTROL_REQUIRED'); reclaimDesktopControl(resolve(model.clients, sourceClientId, 'Client').sessionId); return { released: true } }
    let remoteTab = typeof args.tab === 'string' ? args.tab : sourceClientId ? model.clients.find(client => client.id === sourceClientId)?.paneId : undefined
    let remoteView = remoteTab ? remotePages.get(remoteTab)?.view : undefined
    if (remoteTab && remoteView && !target?.remote && ['cycle-window', 'cycle-pane'].includes(method) && remoteView.panes.length) {
      let index = remoteView.panes.findIndex(pane => pane.id === remoteView.pane)
      let next = remoteView.panes[(index + (Number(args.direction) < 0 ? -1 : 1) + remoteView.panes.length) % remoteView.panes.length]
      tabs.get(remoteTab)?.contents.send('remote-client-action', { type: 'switch', pane: next.id } satisfies RemoteViewAction)
      return { remote: true }
    }
    if (remoteTab && remoteView && (method === 'remote.action' || ['navigate', 'back', 'forward', 'reload', 'hard-reload', 'stop'].includes(method))) {
      let workspace = target?.remote && remoteWorkspaces.get(target.remote.clientId)
      if (method === 'remote.action' && args.action === 'disconnect' && workspace) { disconnectRemoteWorkspace(target!.remote!.clientId); return { disconnected: true } }
      if (method === 'remote.action' && args.action === 'watch' && workspace) { await execute({ method: 'select-pane', args: { client: sourceClientId, pane: remoteTab, focus: false } }, sourceClientId); workspace.blocked.delete(remoteTab); if (remotePages.get(remoteTab)?.view) remotePages.get(remoteTab)!.view!.error = undefined; void scheduleVisuals(); return { remote: true } }
      let action: RemoteViewAction
      if (method === 'remote.action') {
        if (!sourceClientId || !workspace && model.clients.find(client => client.id === sourceClientId)?.paneId !== remoteTab) throw new Error('Select the remote session first')
        if (args.action === 'switch' && typeof args.target === 'string' && remoteView.panes.some(pane => pane.id === args.target)) action = { type: 'switch', pane: args.target }
        else if (args.action === 'acquire' && remoteView.canControl) action = { type: 'acquire' }
        else if (args.action === 'release') action = { type: 'release' }
        else throw new Error('Unknown remote action')
      } else {
        if (!remoteView.controlling) throw new Error('Take control to navigate the remote session')
        action = { type: 'command', method, args: { ...(method === 'navigate' ? { url: normalizeUrl(required(args, 'url'), searchAppForSession(tabById(model, remoteTab).session)) } : {}), ...(workspace ? { tab: remoteView.pane } : {}) } }
      }
      if (workspace) workspace.metadata.webContents.send('remote-client-action', action)
      else tabs.get(remoteTab)?.contents.send('remote-client-action', action)
      return { remote: true }
    }
    if (method === 'remote.attention-verify') {
      if (sourceClientId || remoteActor.getStore()) throw new Error('Only the originating task can verify help')
      validateAgentRequirements(args, configuration?.automation.agents ?? DEFAULT_AGENTS)
      let pane = paneById(model,required(args,'pane')).pane
      let outcome = required(args,'outcome')
      if (!['verified','verification-failed'].includes(outcome)) throw new Error('Use verified or verification-failed')
      let result = attention.verify(pane.id,required(args,'episode'),required(args,'attempt'),required(args,'agentId'),outcome as 'verified' | 'verification-failed',typeof args.code === 'string' ? args.code : undefined)
      publish(); return result
    }
    checkControl(method, args, sourceClientId)
    if (isAutomationCommand(sourceClientId) && typeof args.tab === 'string' && ['navigate','back','forward','reload','hard-reload','stop','eval','click','type','key','cdp','forms.fill','plugin.run','kill-pane','kill-window','kill-session'].includes(method)) attention.assert(args.tab)
    if (method === 'remote.attention') {
      if (!sourceClientId) validateAgentRequirements(args, configuration?.automation.agents ?? DEFAULT_AGENTS)
      let { pane, session } = paneById(model, required(args,'pane'))
      if (session.ephemeral) throw new Error('Use a persistent session for remote help')
      updateAgentInfo(pane,args)
      let originator = typeof args.agentId === 'string' ? args.agentId : pane.agentId
      let result = attention.request(pane.id,session.id,required(args,'episode'),originator)
      save(); publish()
      return args.wait === true && originator ? attention.wait(result.episode,originator,Number(args.timeout) || 300000) : result
    }
    if (method === 'remote.attention-wait') {
      if (sourceClientId || remoteActor.getStore()) throw new Error('Only the originating task can wait for help')
      validateAgentRequirements(args, configuration?.automation.agents ?? DEFAULT_AGENTS)
      let pane = paneById(model,required(args,'pane')).pane, episode = required(args,'episode'), originator = required(args,'agentId')
      if (!attention.active().some(item => item.pane === pane.id && item.episode === episode && item.originator === originator)) throw new Error('ATTENTION_CHANGED')
      return attention.wait(episode,originator,Number(args.timeout) || 300000)
    }
    if (method === 'agent.input-lock.override') {
      if (!sourceClientId) throw new Error('Override agent locks in the bmux UI')
      let { pane } = paneById(model, required(args, 'pane'))
      if (typeof args.enabled !== 'boolean') throw new Error('enabled must be true or false')
      return { expiresAt: setAgentInputOverride(sourceClientId, pane, args.enabled) ?? null }
    }
    if (method === 'agent.cursor.set') {
      if (!sourceClientId) throw new Error('Change agent cursor visibility in the bmux UI')
      let { pane } = paneById(model, required(args, 'pane'))
      if (args.agentId !== pane.agentId) throw new Error('The agent in this browser pane has changed; reopen Agent information')
      if (typeof args.hidden !== 'boolean') throw new Error('hidden must be true or false')
      let live = tabs.get(pane.id)
      await virtualMouse.setHidden(pane.id, args.hidden, async (method, params) => {
        if (!live || live.contents.isDestroyed() || live.contents.isCrashed()) return
        let debuggerApi = live.contents.debugger
        if (!debuggerApi.isAttached()) debuggerApi.attach('1.3')
        return debuggerApi.sendCommand(method, params)
      })
      if (args.hidden) collapseAgentOverlay(sourceClientId + ':' + pane.id)
      else if (automationPointerTabs.has(pane.id)) showAutomationPointer(pane.id)
      publish()
      return { hidden: args.hidden }
    }
    if (method === 'agent.focus') {
      if (!sourceClientId) throw new Error('Focus agents from the bmux UI')
      let paneId = required(args, 'pane'), agentId = required(args, 'agentId')
      let pane = model.sessions.flatMap(session => session.windows.flatMap(window => window.panes)).find(pane => pane.id === paneId)
      let saved = automationSafety?.status().profiles.filter(usage => !pane || usage.profileId === pane.profileId).flatMap(usage => usage.actors ?? []).find(actor => actor.paneId === paneId && actor.agentId === agentId)
      let actor = agentRegistry.get(agentId) ?? (pane?.agentId === agentId ? pane : pane?.lastAgentInteraction?.agentId === agentId ? pane.lastAgentInteraction : saved)
      if (!actor) throw new Error('The agent in this browser pane has changed; reopen Agent information')
      if (JSON.stringify(args.agentOrigin ?? null) !== JSON.stringify(actor.agentOrigin ?? null)) throw new Error('The agent terminal in this browser pane has changed; reopen Agent information')
      return focusAgent(actor, configuration?.automation.agents ?? DEFAULT_AGENTS)
    }
    if (method === 'automation.agents.set') {
      if (!sourceClientId) throw new Error('Change agent identification in the bmux UI')
      let keys = (['requireId', 'requireType'] as const).filter(key => args[key] !== undefined)
      if (!keys.length || keys.some(key => typeof args[key] !== 'boolean')) throw new Error('Agent requirements must be true or false')
      for (let key of keys) configuration?.update(['automation', 'agents', key], args[key])
      return Object.fromEntries(keys.map(key => [key, args[key]]))
    }
    if (method === 'automation.status') return automation?.status() ?? []
    if (method === 'automation.safety') return automationSafety?.status()
    if (method === 'pane.anti-bot.set') {
      if (!sourceClientId) throw new Error('Change pane bot protection in the bmux UI')
      let { pane } = paneById(model, required(args, 'pane'))
      if (typeof args.enabled !== 'boolean') throw new Error('enabled must be true or false')
      configuration?.update(['automation', 'safety', 'panes', pane.id], args.enabled)
      return { enabled: args.enabled }
    }
    if (method === 'automation.safety.set') {
      if (!sourceClientId) throw new Error('Change bot limits in the bmux UI')
      let profile = resolve(model.profiles, required(args, 'profile'), 'Profile')
      if (args.host !== undefined || args.jobId !== undefined) {
        if (args.key !== 'maxSessionMinutes') throw new Error('Choose the session limit')
        let host = args.host === undefined ? undefined : required(args, 'host')
        if (host && automationWebsiteHost(`https://${host}`) !== host) throw new Error('Choose a website hostname')
        let jobId = args.jobId === undefined ? undefined : required(args, 'jobId')
        if (jobId && (jobId.length > 128 || /[\x00-\x1f\x7f]/.test(jobId))) throw new Error('Choose a ClawTab job ID')
        let value = args.value === null ? undefined : updateAutomationSafetyLimit(configuration?.automation.safety ?? DEFAULT_AUTOMATION.safety, args.key, args.value)
        configuration?.update(jobId ? ['automation', 'safety', 'jobSessionMinutes', jobId] : ['automation', 'safety', 'siteSessionMinutes', profile.id, host!], value)
        return { value: value ?? null }
      }
      let value = args.key === 'simulateMouseMovement' ? (() => { if (typeof args.value !== 'boolean') throw new Error('simulateMouseMovement must be true or false'); return args.value })() : updateAutomationSafetyLimit(configuration?.automation.safety ?? DEFAULT_AUTOMATION.safety, args.key, args.value)
      configuration?.update(['automation', 'safety', 'profileLimits', profile.id, String(args.key)], value)
      return { value }
    }
    if (method === 'profile.anti-bot.set') {
      if (!sourceClientId) throw new Error('Change bot protection in the profile view')
      let profile = resolve(model.profiles, required(args, 'profile'), 'Profile')
      if (typeof args.enabled !== 'boolean') throw new Error('enabled must be true or false')
      configuration?.update(['automation', 'safety', 'profiles', profile.id], args.enabled)
      return { enabled: args.enabled }
    }
    if (method === 'profile.anti-bot.site.set' || method === 'profile.anti-bot.site.remove') {
      if (!sourceClientId) throw new Error('Change excluded websites in the bmux UI')
      let profile = resolve(model.profiles, required(args, 'profile'), 'Profile')
      let host = required(args, 'host')
      if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(host)) throw new Error('host must be a hostname')
      let previous = configuration?.automation.safety.sites?.[profile.id]?.[host]
      let exclusion = method.endsWith('.remove') ? undefined : updateAutomationSiteExclusion(previous, args.enabled, args.durationMinutes)
      configuration?.update(['automation', 'safety', 'sites', profile.id, host], exclusion)
      return { exclusion }
    }
    if (method === 'automation.reset-all-sessions') {
      if (!sourceClientId) throw new Error('Reset bot sessions in the bmux UI')
      for (let profileId of new Set((automationSafety?.status().profiles ?? []).map(profile => profile.profileId))) automationSafety?.resetSession(profileId)
      return { reset: true }
    }
    if (method === 'automation.reset-session') {
      if (!sourceClientId) throw new Error('Reset the automation session in the bmux UI alert or Profile > Bot')
      let profile = resolve(model.profiles, required(args, 'profile'), 'Profile')
      return automationSafety?.resetSession(profile.id, typeof args.host === 'string' ? args.host : undefined)
    }
    if (method === 'automation.resume') {
      if (!sourceClientId) throw new Error('Resume automation from the bmux command prompt')
      let client = resolve(model.clients, sourceClientId, 'Client'), tabId = required(args, 'tab')
      let { pane } = tabById(model, tabId)
      if (client.paneId !== pane.id) throw new Error('Select the affected pane before resuming automation')
      let page = await inspectAutomationPage(tabId)
      if (!/^https?:\/\//.test(page.url)) throw new Error('Open the affected website before resuming automation')
      let result = automationSafety?.resume(pane.profileId, page)
      let episode = attention.active().find(item => item.pane === pane.id)
      let acknowledgement = episode && requiresTaskVerification(episode) ? attention.acknowledge(pane.id,episode.episode,episode.revision,randomUUID()) : undefined
      if (!acknowledgement) attention.resolve(pane.id)
      publish(); return acknowledgement ?? result
    }
    if (method === 'automation.acquire') {
      if (!sourceClientId && (configuration?.automation.agents.requireId ?? false) && !args.agentId) validateAgentRequirements(args, configuration?.automation.agents ?? DEFAULT_AGENTS)
      let paneId = required(args, 'pane'), { pane, session } = paneById(model, paneId), tabId = pane.id
      if (AGENT_KEYS.some(key => args[key] !== undefined)) { updateAgentInfo(pane, args); save(); publish() }
      if (!automation) throw new Error('Automation policy unavailable')
      let lease = automation.acquire({ profileId: pane.profileId, tabId, url: normalizeUrl(required(args, 'url'), searchAppForSession(session)) })
      tabAutomation.set(tabId, lease.token)
      return lease
    }
    if (method === 'automation.release') {
      let token = required(args, 'token')
      for (let [tabId, active] of tabAutomation) if (active === token) tabAutomation.delete(tabId)
      return automation?.release(token)
    }
    if (method === 'site-info.open' || method === 'pane.control') {
      let control = method === 'site-info.open' ? 'site-info' : required(args, 'control')
      if (!['site-info', 'camera-access', 'microphone-access', 'profiles', 'extensions', 'proxy', 'adblock-popup', 'dark-mode-popup'].includes(control)) throw new Error('Invalid pane control')
      if (!sourceClientId) throw new Error('Trusted UI required')
      let client = resolve(model.clients, sourceClientId, 'Client')
      let { pane, window } = paneById(model, args.pane ?? client.paneId)
      if (window.id !== client.windowId) throw new Error('Pane is not in this client window')
      await execute({ method: 'select-pane', args: { client: client.id, pane: pane.id, focus: false } })
      let chrome = clients.get(client.id)!.chrome.webContents
      chrome.focus(); chrome.send('focus-control', control)
      return null
    }
    if (method === 'memory') {
      if (args.history !== undefined && typeof args.history !== 'boolean') throw new Error('history must be a boolean')
      return memory.report(args.history === true)
    }
    let automatedMethods = new Set(['navigate', 'wait', 'dom', 'eval', 'click', 'type', 'key', 'screenshot', 'cdp', 'back', 'forward', 'reload', 'hard-reload', 'scroll', 'history.go-to', 'forms.inspect', 'forms.fill'])
    if (sourceClientId && ['navigate', 'reload', 'hard-reload', 'back', 'forward', 'history.go-to'].includes(method) && typeof args.tab === 'string') automationPointerTabs.delete(args.tab)
    if (isAutomationCommand(sourceClientId) && (automatedMethods.has(method) || ['plugin.run', 'automation.acquire'].includes(method) || ['new-window', 'new-pane', 'split-window', 'tab.create'].includes(method) && args.url !== undefined) && (configuration?.automation.agents.requireId ?? false) && !args.agentId) validateAgentRequirements(args, configuration?.automation.agents ?? DEFAULT_AGENTS)
    if (!sourceClientId && !humanInput.getStore() && (AGENT_KEYS.some(key => args[key] !== undefined)) && typeof args.tab === 'string' && (automatedMethods.has(method) || method === 'plugin.run')) {
      let { pane } = tabById(model, args.tab)
      updateAgentInfo(pane, args); save(false); agentStatePublisher.request()
    }
    if (isAutomationCommand(sourceClientId) && automatedMethods.has(method) && typeof args.tab === 'string') {
      let { pane, session } = tabById(model, args.tab)
      let targetUrl = automationTargetUrl(method, args)
      await guardAutomation({ profileId: pane.profileId, paneId: args.tab }, targetUrl ? normalizeUrl(targetUrl, searchAppForSession(session)) : undefined, paceAutomationCommand(method, args), ['navigate', 'reload', 'hard-reload'].includes(method))
      tabs.get(args.tab)?.inputLock?.showCommand(agentCommandLabel(method, args))
      if (['navigate', 'back', 'forward', 'reload', 'hard-reload', 'history.go-to'].includes(method) || method === 'cdp' && ['Page.navigate', 'Page.reload', 'Page.navigateToHistoryEntry'].includes(String(args.method))) showAutomationPointer(args.tab)
    }
    if (!sourceClientId && !humanInput.getStore() && !remotePerson(remoteActor.getStore()?.owner) && automation && automatedMethods.has(method) && typeof args.tab === 'string') {
      let { pane, tab, session } = tabById(model, args.tab)
      let url = method === 'navigate' ? normalizeUrl(required(args, 'url'), searchAppForSession(session)) : tabs.get(args.tab)?.contents.getURL() || tab.url
      let token = typeof args._automationLease === 'string' ? args._automationLease : undefined
      automation.authorize({ profileId: pane.profileId, tabId: args.tab, url, token, kind: ['navigate', 'back', 'forward', 'reload', 'hard-reload'].includes(method) ? 'navigation' : ['click', 'type', 'key', 'scroll'].includes(method) || method === 'cdp' && String(args.method).startsWith('Input.') ? 'activity' : undefined, record: !['navigate', 'back', 'forward', 'reload', 'hard-reload'].includes(method) })
      if (token) tabAutomation.set(args.tab, token)
    }
    if (!sourceClientId && !humanInput.getStore() && automation && ['new-window', 'new-pane', 'split-window', 'tab.create'].includes(method) && typeof args.url === 'string') {
      let profileId = typeof args.profile === 'string' ? args.profile : method === 'new-window' ? resolve(model.sessions, args.session, 'Session').defaultProfileId : typeof args.pane === 'string' ? paneById(model, args.pane).session.defaultProfileId : ''
      let searchApp = method === 'new-window' ? searchAppForSession(resolve(model.sessions, args.session, 'Session')) : typeof args.pane === 'string' ? searchAppForSession(paneById(model, args.pane).session) : undefined
      if (matchingAutomationGroup(configuration?.automation ?? DEFAULT_AUTOMATION, profileId, normalizeUrl(args.url, searchApp))) throw new Error('Create a blank pane, then acquire an automation lease before navigating to this site')
    }
    if (isAutomationCommand(sourceClientId) && ['new-window', 'new-pane', 'split-window', 'tab.create'].includes(method) && typeof args.url === 'string') {
      let session = method === 'new-window' ? resolve(model.sessions, args.session, 'Session') : paneById(model, args.pane).session
      let profileId = resolve(model.profiles, args.profile ?? session.defaultProfileId, 'Profile').id
      await automationSafety?.before(profileId, async () => ({ url: 'about:blank' }), normalizeUrl(args.url, searchAppForSession(session)), true, { paneId: '', ...agentInfo(args) }, false)
    }
    if (method === 'window.audio.toggle' || method === 'session.audio.toggle') {
      if (!sourceClientId) throw new Error('Trusted UI required')
      let window = method === 'window.audio.toggle' ? resolveWindow(model, args.window) : undefined
      let session = window ? undefined : resolve(model.sessions, args.session, 'Session')
      let panes = window?.panes ?? session!.windows.flatMap(window => window.panes)
      let playing = panes.filter(pane => audio[pane.id]?.playing)
      if (!playing.length) return null
      let muted = playing.some(pane => !audio[pane.id]?.muted)
      if (!muted) for (let pane of playing) {
        let live = tabs.get(pane.id)
        if (!live || live.disposed || live.contents.isDestroyed() || remotePages.has(pane.id)) continue
        let url = live.contents.getURL()
        if (!soundAllowed(pane.id, url) && !soundBlocked(pane.id, url)) setSoundPermission(pane.id, url, true)
      }
      for (let pane of panes) {
        let live = tabs.get(pane.id)
        if (!live || live.disposed || live.contents.isDestroyed()) continue
        live.muted = muted
        if (pane.muted && !muted) delete pane.muted
      }
      for (let [id, page] of tabs) applySound(id, page)
      publish()
      return { ...(window ? { window: window.id } : { session: session!.id }), muted }
    }
    if (method === 'window.menu') {
      if (!sourceClientId) throw new Error('Trusted UI required')
      let client = resolve(model.clients, sourceClientId, 'Client')
      let session = resolve(model.sessions, client.sessionId, 'Session')
      let window = resolve(session.windows, args.window, 'Window')
      let index = session.windows.indexOf(window)
      let invoke = (action: string, actionArgs: Record<string, unknown> = {}) => { void execute({ method: action, args: actionArgs }).catch(reportError) }
      Menu.buildFromTemplate([
        { label: 'Open Window', enabled: client.windowId !== window.id, click: () => invoke('select-window', { client: client.id, window: window.id }) },
        { type: 'separator' },
        { label: 'New Window', click: () => invoke('new-window', { session: session.id, client: client.id }) },
        { label: window.pinned ? 'Unpin Window' : 'Pin Window', click: () => invoke('toggle-window-pin', { window: window.id }) },
        { label: 'Duplicate Window', click: () => invoke('duplicate-window', { window: window.id, client: client.id }) },
        { type: 'separator' },
        { label: window.locked ? 'Unlock Window' : 'Lock Window', enabled: !window.panes.some(pane => model.accountSeals?.[pane.id]), icon: lockMenuIcon('window'), click: () => invoke(window.locked ? 'unlock-window' : 'lock-window', { window: window.id }) },
        { label: window.lockedViewports ? 'Unlock Viewport' : 'Lock Viewport', enabled: !window.panes.some(pane => model.accountSeals?.[pane.id]), icon: lockMenuIcon('viewport'), click: () => invoke(window.lockedViewports ? 'unlock-viewport' : 'lock-viewport', { window: window.id, client: client.id }) },
        { type: 'separator' },
        { label: 'Move Left', enabled: index > 0 && !!session.windows[index - 1].pinned === !!window.pinned, click: () => invoke('reorder-window', { client: client.id, window: window.id, target: session.windows[index - 1].id, position: 'before' }) },
        { label: 'Move Right', enabled: index < session.windows.length - 1 && !!session.windows[index + 1].pinned === !!window.pinned, click: () => invoke('reorder-window', { client: client.id, window: window.id, target: session.windows[index + 1].id, position: 'after' }) },
        { type: 'separator' },
        { label: 'Close Window', enabled: !window.locked, click: () => invoke('kill-window', { window: window.id, confirm: true }) },
      ]).popup({ window: clients.get(client.id)!.window })
      return null
    }
    if (method === 'pane.menu' || method === 'pane.close' || method === 'float.bounds') {
      if (!sourceClientId) throw new Error('Trusted UI required')
      let client = resolve(model.clients, sourceClientId, 'Client')
      let { window, pane } = paneById(model, args.pane)
      if (client.windowId !== window.id) throw new Error('Pane is not in this client window')
      if (method === 'pane.menu') { Menu.buildFromTemplate(paneMenu(pane.id, client.id)).popup({ window: clients.get(client.id)!.window }); return null }
      if (method === 'pane.close') return execute({ method: 'kill-pane', args: { pane: pane.id } })
      let placement = window.floating?.find(item => item.paneId === pane.id)
      if (!placement || client.zoomedPaneId) throw new Error('Pane is not floating')
      let edge = splitEdges.find(edge => edge === args.splitEdge)
      if (args.commit === true && edge && window.layout) {
        dockAtEdge(window, pane.id, edge)
        changed(); await visualQueue; return null
      }
      let values = { x: Number(args.x), y: Number(args.y), width: Number(args.width), height: Number(args.height) }
      if (!Object.values(values).every(Number.isFinite)) throw new Error('Invalid floating bounds')
      Object.assign(placement, clampFloat({ ...placement, ...values }, client.width, client.height - 28))
      if (args.commit === true) rememberPlacement(window, placement, client.width, client.height - 28)
      await scheduleVisuals()
      if (args.commit === true) save()
      return placement
    }
    if (method.startsWith('extension.')) {
      let selected = sourceClientId ? model.clients.find(client => client.id === sourceClientId)?.paneId : undefined
      let tab = typeof args.tab === 'string' ? tabById(model, args.tab) : selected ? tabById(model, selected) : undefined
      let privateOwner = typeof args.session === 'string' ? model.sessions.find(item => item.id === args.session && item.private) : tab?.session.private ? tab.session : undefined
      let owner = resolve(model.profiles, args.profile ?? tab?.pane.profileId, 'Profile')
      let profile = connectionProfile(model, tab?.pane.profileId === owner.id ? paneConnectionId(tab.pane) : defaultConnectionId(owner))
      let connectionIds = (item: Profile) => [item.id, ...(item.connections ?? []).map(connection => connection.id)]
      let extensionKey = privateOwner ? `private:${privateOwner.id}:${profile.id}` : profile.id
      browserSession(profile.id, privateOwner?.id)
      await profileNetworkReady.get(extensionKey)
      if (privateOwner) {
        if (method === 'extension.list') return extensions.listPrivate(extensionKey)
        if (method === 'extension.load' || method === 'extension.enable') return extensions.enablePrivate(extensionKey, required(args, method === 'extension.load' ? 'path' : 'id'))
        if (method === 'extension.disable' || method === 'extension.remove') return extensions.disablePrivate(extensionKey, required(args, 'id'))
        if (method === 'extension.install-bitwarden') throw new Error('Install extensions in a regular profile before enabling them privately')
        if (method === 'extension.share-sign-in' || method === 'extension.sign-ins') throw new Error('Private sessions do not share extension sign-ins')
        if (method === 'extension.toolbar') throw new Error('Private sessions do not show extensions next to the URL bar')
      }
      if (method === 'extension.list') return extensions.list(profile.id)
      if (method === 'extension.load') return extensions.load(profile.id, required(args, 'path'))
      if (method === 'extension.install-bitwarden') {
        let before = await extensions.list(profile.id)
        let current = before.extensions.find(extension => extension.name === 'Bitwarden Password Manager')
        let installed = await extensions.load(profile.id, await installBitwardenExtension(dataDirectory, current?.path))
        for (let extension of before.extensions) if (extension.name === installed.name && extension.id !== installed.id) await extensions.remove(profile.id, extension.id)
        return installed
      }
      if (method === 'extension.enable') return extensions.enable(profile.id, required(args, 'id'))
      if (method === 'extension.disable') return extensions.disable(profile.id, required(args, 'id'))
      if (method === 'extension.remove') return extensions.remove(profile.id, required(args, 'id'))
      if (method === 'extension.share-sign-in') {
        if (typeof args.enabled !== 'boolean') throw new Error('enabled must be true or false')
        let signOut = args.signOut ?? []
        if (!Array.isArray(signOut)) throw new Error('signOut must be a list of profiles')
        let owners = signOut.map(id => resolve(model.profiles, id, 'Profile'))
        let { shareSignIn, failed } = await extensions.setShareSignIn(args.enabled, owners.flatMap(connectionIds))
        return { shareSignIn, failed: owners.filter(owner => connectionIds(owner).some(id => failed.includes(id))).map(owner => owner.name) }
      }
      if (method === 'extension.sign-ins') {
        let copies = await extensions.bitwardenProfiles()
        return model.profiles.filter(owner => connectionIds(owner).some(id => copies.includes(id))).map(({ id, name }) => ({ id, name }))
      }
      if (method === 'extension.toolbar') {
        if (typeof args.enabled !== 'boolean') throw new Error('enabled must be true or false')
        return extensions.setToolbar(profile.id, required(args, 'id'), args.enabled)
      }
      if (method === 'extension.open' || method === 'extension.options') {
        let client = sourceClientId ? model.clients.find(client => client.id === sourceClientId) : undefined
        let pane = client?.paneId ? paneById(model, client.paneId).pane : undefined
        let activeTab = pane && paneConnectionId(pane) === profile.id && (!privateOwner || paneById(model, pane.id).session.id === privateOwner.id) ? tabs.get(pane.id) : undefined
        return extensions.open(extensionKey, required(args, 'id'), !!sourceClientId && sourceClientId === focusedClientId, activeTab && { contents: activeTab.contents, parent: activeTab.parent }, method === 'extension.options' ? 'options' : 'popup')
      }
      throw new Error('Unknown extension command')
    }
    if (method.startsWith('forms.')) {
      if (!savedForms) throw new Error('Saved forms are not ready')
      let context = (args._formsContext as PluginContext | undefined) ?? pluginContext({ paneId: required(args, 'tab') })
      if (context.paneId && tabById(model, context.paneId).session.private) throw new Error('Saved forms are unavailable in private sessions')
      return savedForms(method, args, context, (args._formsSignal as AbortSignal | undefined) ?? new AbortController().signal)
    }
    if (method === 'plugin.social-hooks.get') return socialHooks?.state(required(args, 'id'), String(args.profile ?? ''), String(args.hook ?? ''))
    if (method === 'plugin.social-hooks.save') return socialHooks?.save(required(args, 'id'), String(args.profile ?? ''), args.config as SocialHookConfig | null, String(args.hook ?? ''))
    if (method === 'plugin.enable' || method === 'plugin.hooks') {
      let id = required(args, 'id')
      if (!configuration || !plugins?.list().some(plugin => plugin.id === id) || typeof args.enabled !== 'boolean') throw new Error('Plugin and enabled flag required')
      configuration.update(['plugins', id, method === 'plugin.hooks' ? 'hooks' : 'enabled'], args.enabled); return plugins.list()
    }
    if (method === 'browser.status') return toolsState()
    if (method === 'bookmark.open') {
      let profile = resolve(model.profiles, required(args, 'profile'), 'Profile')
      let bookmark = bookmarkById(profile.bookmarks ?? [], required(args, 'bookmark'))
      if (!bookmark?.url || !/^(https?:|file:)/i.test(bookmark.url)) throw new Error('Supported bookmark required')
      let url = parameterizedBookmarkUrl(bookmark.url, bookmarkParameters[profile.id]?.[bookmark.id]), source = { profileId: profile.id, bookmarkId: bookmark.id }
      if (typeof args.tab === 'string') {
        let { pane } = tabById(model, args.tab)
        if (pane.profileId !== profile.id) throw new Error('Bookmark and pane profiles must match')
        pane.bookmarkSource = source
        save()
        return execute({ method: 'navigate', args: { tab: args.tab, url, waitUntil: 'none' } }, sourceClientId)
      }
      return execute({ method: 'new-window', args: { session: args.session, client: args.client, profile: profile.id, url, _bookmarkSource: source } }, sourceClientId)
    }
    if (method === 'bookmark.plugins.update') {
      let profile = resolve(model.profiles, required(args, 'profile'), 'Profile')
      let bookmark = bookmarkById(profile.bookmarks ?? [], required(args, 'bookmark'))
      if (!bookmark?.url) throw new Error('Bookmark not found')
      let pluginId = required(args, 'id'), previous = bookmarkPlugins[profile.id]?.[bookmark.id] ?? []
      let attachments = previous.filter(item => item.id !== pluginId)
      if (args.remove !== true) {
        let plugin = plugins?.list().find(item => item.id === pluginId)
        if (!plugin?.enabled || !plugin.bookmark) throw new Error('Bookmark plugin unavailable or disabled')
        if (!matchesBookmarkPlugin(plugin.bookmark.matches, bookmark.url)) throw new Error('Plugin does not match this bookmark')
        if (typeof args.enabled !== 'boolean') throw new Error('Plugin enabled flag required')
        let attachment: BookmarkPluginAttachment = { id: pluginId, enabled: args.enabled, values: bookmarkPluginValues(plugin.bookmark, args.values) }
        let index = previous.findIndex(item => item.id === pluginId)
        attachments.splice(index < 0 ? attachments.length : index, 0, attachment)
        if (attachments.length > 32) throw new Error('Too many bookmark plugins')
      }
      let next = { ...bookmarkPlugins, [profile.id]: { ...bookmarkPlugins[profile.id], [bookmark.id]: attachments } }
      writeBookmarkPlugins(bookmarkPluginFile, next); bookmarkPlugins = next; publish()
      await bookmarkPluginPages?.refreshAll()
      return attachments
    }
    if (method === 'bookmark.add') {
      let { tab, pane } = tabById(model, required(args, 'tab'))
      let profile = resolve(model.profiles, args.profile ?? pane.profileId, 'Profile')
      let url = tabs.get(tab.id)?.contents.getURL() || tab.url
      if (!/^(https?:|file:)/i.test(url)) throw new Error('Open a web page before bookmarking it')
      let title = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : tabs.get(tab.id)?.contents.getTitle().trim() || tab.title || url
      let result = saveBookmark(profile, { url, title, folderId: typeof args.folder === 'string' && args.folder ? args.folder : undefined }, () => id('bookmark'))
      save()
      return result
    }
    if (method === 'bookmark.folder.add') {
      let { pane } = tabById(model, required(args, 'tab'))
      let profile = resolve(model.profiles, args.profile ?? pane.profileId, 'Profile')
      let title = required(args, 'title').trim()
      if (!title || title.length > 200) throw new Error('Folder name must be between 1 and 200 characters')
      let result = createBookmarkFolder(profile, { title, parentId: typeof args.parent === 'string' && args.parent ? args.parent : undefined }, () => id('bookmark-folder'))
      save()
      return result
    }
    if (method === 'bookmark.reorder') {
      let profile = resolve(model.profiles, required(args, 'profile'), 'Profile')
      let direction = required(args, 'direction')
      if (direction !== 'up' && direction !== 'down') throw new Error('Direction must be up or down')
      let result = reorderBookmark(profile, required(args, 'bookmark'), direction)
      if (result.moved) save()
      return result
    }
    if (method === 'bookmark.move') {
      let profile = resolve(model.profiles, required(args, 'profile'), 'Profile')
      let position = required(args, 'position')
      if (position !== 'before' && position !== 'after') throw new Error('Position must be before or after')
      let result = moveBookmark(profile, required(args, 'bookmark'), required(args, 'target'), position)
      if (result.moved) save()
      return result
    }
    if (method === 'bookmark.update') {
      let profile = resolve(model.profiles, required(args, 'profile'), 'Profile')
      let title = args.title, url = args.url
      if (title === undefined && url === undefined) throw new Error('Bookmark title or URL required')
      if (title !== undefined && (typeof title !== 'string' || !title.trim() || title.length > 200)) throw new Error('Bookmark title must be between 1 and 200 characters')
      if (url !== undefined && (typeof url !== 'string' || url.length > 4096 || !/^(https?:|file:)/i.test(url) || !URL.canParse(url))) throw new Error('Bookmark URL must be an HTTP, HTTPS, or file URL')
      let bookmarkId = required(args, 'bookmark')
      let previousUrl = bookmarkById(profile.bookmarks ?? [], bookmarkId)?.url
      let settings = bookmarkParameters[profile.id]?.[bookmarkId]
      if (typeof url === 'string' && previousUrl && url !== previousUrl && settings) {
        let updated = bookmarkParametersAfterUrlChange(previousUrl, url, settings)
        if (updated !== settings) {
          let next = { ...bookmarkParameters, [profile.id]: { ...bookmarkParameters[profile.id], [bookmarkId]: updated } }
          writeBookmarkParameters(parameterFile, next)
          bookmarkParameters = next
        }
      }
      let bookmark = updateBookmark(profile, bookmarkId, { title: title === undefined ? undefined : (title as string).trim(), url: url as string | undefined })
      save()
      return bookmark
    }
    if (method === 'bookmark.remove') {
      let profile = resolve(model.profiles, required(args, 'profile'), 'Profile')
      let bookmarkId = required(args, 'bookmark')
      let bookmark = bookmarkById(profile.bookmarks ?? [], bookmarkId)
      if (!bookmark) throw new Error('Bookmark not found')
      let removedIds = (item: typeof bookmark): string[] => [item.id, ...(item.children ?? []).flatMap(removedIds)]
      let pluginSettings = { ...bookmarkPlugins[profile.id] }
      for (let id of removedIds(bookmark)) delete pluginSettings[id]
      let nextPlugins = { ...bookmarkPlugins, [profile.id]: pluginSettings }
      writeBookmarkPlugins(bookmarkPluginFile, nextPlugins)
      bookmarkPlugins = nextPlugins
      let settings = { ...bookmarkParameters[profile.id] }
      for (let id of removedIds(bookmark)) delete settings[id]
      let next = { ...bookmarkParameters, [profile.id]: settings }
      writeBookmarkParameters(parameterFile, next)
      removeBookmark(profile, bookmarkId)
      bookmarkParameters = next
      await bookmarkPluginPages?.refreshAll()
      save()
      return { removed: true }
    }
    if (method === 'bookmark.parameters.update') {
      let profile = resolve(model.profiles, required(args, 'profile'), 'Profile')
      let bookmark = bookmarkById(profile.bookmarks ?? [], required(args, 'bookmark'))
      if (!bookmark?.url) throw new Error('Bookmark not found')
      let values = args.values, hidden = args.hidden
      if (!values || typeof values !== 'object' || Array.isArray(values) || !Array.isArray(hidden)
        || Object.values(values).some(value => typeof value !== 'string' || value.length > 2048)) throw new Error('Invalid bookmark parameters')
      let keys = new Set(editableBookmarkParameters(bookmark.url, { values: values as Record<string, string>, hidden: [] }).map(([key]) => key))
      if (Object.entries(values).some(([key, value]) => !keys.has(key) || (key.startsWith('x:') && !/^\d+$/.test(value as string)))
        || hidden.some(key => typeof key !== 'string' || !keys.has(key))) throw new Error('Invalid bookmark parameters')
      let next = { ...bookmarkParameters, [profile.id]: { ...bookmarkParameters[profile.id], [bookmark.id]: { values: values as Record<string, string>, hidden: hidden as string[] } } }
      writeBookmarkParameters(parameterFile, next)
      bookmarkParameters = next
      publish()
      return next[profile.id][bookmark.id]
    }
    if (method === 'browser.update-filters') { void filters?.update(); return { updating: true } }
    if (method === 'browser.reload-scripts') { await pageTools?.reload(); return pageTools?.list() }
    if (method === 'browser.set') {
      if (!configuration) throw new Error('Configuration is not ready')
      let tabId = required(args, 'tab'), { pane } = tabById(model, tabId)
      let url = tabs.get(tabId)?.contents.getURL() ?? '', origin = pageOrigin(url)
      let setting = required(args, 'setting'), scope = args.scope ?? 'site'
      if (scope === 'pane') {
        if (setting !== 'adblock') throw new Error('Pane scope supports adblock only')
        let current = pane.adblock ?? siteSettings(browserSettings(), pane.profileId, url).adblock
        let value = args.value === 'toggle' ? !current : args.value
        if (value !== 'inherit' && typeof value !== 'boolean') throw new Error('Use a boolean or inherit for pane adblock')
        if (value === 'inherit') delete pane.adblock; else pane.adblock = value
        save()
        await pageTools?.refresh(tabId)
        publish()
        return toolsState()
      }
      if (!['adblock', 'darkMode'].includes(setting) || !['site', 'profile', 'global'].includes(String(scope))) throw new Error('Use adblock or darkMode with site, profile, or global scope')
      if (scope === 'site' && !origin) throw new Error('Open an http(s) page first')
      let current = scope === 'global' ? browserSettings() : siteSettings(browserSettings(), pane.profileId, scope === 'profile' ? '' : url)
      let value = args.value === 'toggle' ? setting === 'adblock' ? !current.adblock : current.darkMode === 'dark' ? 'off' : 'dark' : args.value
      let keys = ['browser', ...(scope === 'global' ? [] : ['profiles', pane.profileId]), ...(scope === 'site' ? ['sites', origin] : []), setting]
      configuration.update(keys, value === 'inherit' ? undefined : value)
      return toolsState()
    }
    if (method === 'browser.script') {
      if (!configuration || typeof args.enabled !== 'boolean') throw new Error('Script enabled flag required')
      let index = configuration.browser.userscripts.findIndex(script => script.id === args.id)
      if (index < 0) throw new Error('Userscript not found')
      configuration.update(['browser', 'userscripts', String(index), 'enabled'], args.enabled)
      await pageTools?.reload()
      return pageTools?.list()
    }
    if (method === 'plugin.overlay.show') {
      if (!sourceClientId) throw new Error('Trusted UI required')
      let run = plugins?.runs().find(run => run.id === args.id)
      if (!run?.overlayPaneId) throw new Error('Page overlay is unavailable')
      dismissedPluginOverlays.delete(sourceClientId + ':' + run.id)
      selectedOverlayTabs.set(sourceClientId + ':' + run.overlayPaneId, run.id)
      let preferred = pluginOverlayBounds.get(sourceClientId + ':' + run.overlayPaneId)
      if (preferred) pluginOverlayBounds.set(sourceClientId + ':' + run.overlayPaneId, { ...preferred, collapsed: false, compact: false })
      await execute({ method: 'select-pane', args: { client: sourceClientId, pane: run.overlayPaneId, focus: false } })
      publish(); return null
    }
    if (method.startsWith('pane.overlay.')) {
      if (!sourceClientId) throw new Error('Trusted page overlay UI required')
      let paneId = required(args, 'pane'), current = overlayForClient(sourceClientId, paneId), owner = clients.get(sourceClientId)
      if (!current || !owner) throw new Error('Page overlay is no longer visible')
      let key = sourceClientId + ':' + paneId
      if (method === 'pane.overlay.select') {
        if (!current.tabs.some(tab => tab.id === args.panel)) throw new Error('Overlay tab unavailable')
        selectedOverlayTabs.set(key, String(args.panel))
        let preferred = pluginOverlayBounds.get(key)!
        pluginOverlayBounds.set(key, { ...preferred, collapsed: args.panel === current.selectedTab && !current.bounds.collapsed, compact: false })
      } else if (method === 'pane.overlay.zoom') {
        if (typeof args.zoom !== 'number' || !Number.isFinite(args.zoom) || args.zoom < .5 || args.zoom > 2) throw new Error('Invalid panel zoom')
        pluginOverlayZoom.set(key, args.zoom)
        let preferred = pluginOverlayBounds.get(key)!
        pluginOverlayBounds.set(key, { ...preferred, y: current.bounds.y + current.bounds.height * (current.zoom - args.zoom) })
      } else if (method === 'pane.overlay.bounds') {
        if (['x','y','width','height'].some(key => typeof args[key] !== 'number' || !Number.isFinite(args[key])) || typeof args.collapsed !== 'boolean') throw new Error('Invalid page overlay bounds')
        let preferred = pluginOverlayBounds.get(key)!
        pluginOverlayBounds.set(key, { x: Number(args.x), y: Number(args.y), width: args.width === current.bounds.width ? preferred.width : Number(args.width), height: args.height === current.bounds.height ? preferred.height : Number(args.height), collapsed: args.collapsed, compact: args.compact === true })
      } else if (method === 'pane.overlay.agent-override') {
        if (!current.agent || typeof args.enabled !== 'boolean') throw new Error('Agent control unavailable')
        setAgentInputOverride(sourceClientId, paneById(model, paneId).pane, args.enabled)
        if (args.enabled && owner.window.isFocused() && owner.pluginOverlays.get(paneId)?.webContents.isFocused()) tabs.get(paneId)?.contents.focus()
      } else if (method === 'pane.overlay.agent-info') {
        owner.chrome.webContents.focus(); owner.chrome.webContents.send('focus-control', 'agent-info', paneId)
      } else if (method === 'pane.overlay.pan') {
        if (!current.viewport || typeof args.enabled !== 'boolean') throw new Error('Viewport unavailable')
        setViewportPanMode(paneId, args.enabled)
        if (owner.window.isFocused()) {
          let page = tabs.get(paneId), contents = page?.inputLock?.view?.getVisible() ? page.inputLock.contents : page?.contents
          contents?.focus()
        }
      } else if (method === 'pane.overlay.viewport') {
        if (!current.viewport || !Number.isSafeInteger(args.width) || Number(args.width) < 1 || Number(args.width) > 16384 || !Number.isSafeInteger(args.height) || Number(args.height) < 1 || Number(args.height) > 16384 || typeof args.zoom !== 'number' || !Number.isFinite(args.zoom) || args.zoom < .25 || args.zoom > 3) throw new Error('Invalid viewport settings')
        let { pane, window } = paneById(model, paneId)
        let size = { width: Number(args.width), height: Number(args.height), zoom: args.zoom }
        window.lockedViewports ??= {}; window.lockedViewports[paneId] = { width: size.width, height: size.height }
        model.recentViewports = [size, ...(model.recentViewports ?? []).filter(item => item.width !== size.width || item.height !== size.height || item.zoom !== size.zoom)].slice(0, 3)
        pane.zoom = size.zoom; remoteSizes.delete(paneId)
        let preferred = pluginOverlayBounds.get(key)!
        pluginOverlayBounds.set(key, { ...preferred, collapsed: true, compact: false })
        changed()
      } else throw new Error('Unknown page overlay command')
      refreshPluginOverlay(sourceClientId, owner); publish(); return null
    }
    if (method.startsWith('plugin.overlay.')) {
      if (!sourceClientId) throw new Error('Trusted page overlay UI required')
      let paneId = plugins?.runs().find(run => run.id === args.id)?.overlayPaneId
      let current = paneId ? overlayForClient(sourceClientId, paneId) : undefined, owner = clients.get(sourceClientId)
      if (!current || !current.tabs.some(tab => tab.id === args.id) || !owner) throw new Error('Page overlay is no longer visible')
      if (method === 'plugin.overlay.close') {
        plugins?.cancel(String(args.id))
        dismissedPluginOverlays.add(sourceClientId + ':' + args.id)
        let key = sourceClientId + ':' + current.paneId, preferred = pluginOverlayBounds.get(key)!
        pluginOverlayBounds.set(key, { ...preferred, collapsed: true, compact: false })
        refreshPluginOverlay(sourceClientId, owner)
        if (owner.window.isFocused()) owner.chrome.webContents.focus()
        publish(); return null
      }
      if (method === 'plugin.overlay.copy') {
        let text = plugins?.copyOverlay(String(args.id), required(args, 'copy'))
        if (text === undefined) throw new Error('Payload unavailable')
        clipboard.writeText(text); return { copied: true }
      }
      if (method === 'plugin.overlay.input') return plugins?.overlayInput(String(args.id), required(args, 'control'), args.value)
      if (method === 'plugin.overlay.configure') return plugins?.configureOverlay(String(args.id))
      if (method === 'plugin.overlay.restart') return plugins?.restartOverlay(String(args.id))
      if (method === 'plugin.overlay.bounds') {
        if (['x','y','width','height'].some(key => typeof args[key] !== 'number' || !Number.isFinite(args[key])) || typeof args.collapsed !== 'boolean') throw new Error('Invalid page overlay bounds')
        let key = sourceClientId + ':' + current.paneId, preferred = pluginOverlayBounds.get(key)
        pluginOverlayBounds.set(key, { x: Number(args.x), y: Number(args.y), width: args.width === current.bounds.width ? preferred?.width ?? current.bounds.width : Number(args.width), height: args.height === current.bounds.height ? preferred?.height ?? current.bounds.height : Number(args.height), collapsed: args.collapsed, compact: args.compact === true })
        refreshPluginOverlay(sourceClientId, owner); publish(); return null
      }
      throw new Error('Unknown page overlay command')
    }
    if (method === 'plugin.list') return plugins?.list() ?? []
    if (method === 'plugin.runs') return plugins?.runs() ?? []
    if (method === 'plugin.reload') { plugins?.reload(); return plugins?.list() ?? [] }
    if (method === 'plugin.cancel') return plugins?.cancel(required(args, 'id'))
    if (method === 'plugin.respond') { if (!sourceClientId) throw new Error('Trusted UI required'); return plugins?.respond(sourceClientId, args) }
    if (method === 'dialog.respond') {
      if (!sourceClientId) throw new Error('Trusted UI required')
      let request = dialogPrompts.get(sourceClientId)
      if (!request || request.prompt.id !== args.id) throw new Error('Dialog no longer exists')
      let response = args.response
      if (typeof response !== 'number' || !Number.isInteger(response) || response < 0 || response >= request.prompt.buttons.length) throw new Error('Invalid dialog response')
      request.respond(response)
      return null
    }
    if (method === 'plugin.run') {
      if (!plugins) throw new Error('Plugin host unavailable')
      return plugins.run(required(args, 'action'), { clientId: sourceClientId, paneId: typeof args.tab === 'string' ? args.tab : undefined }, (args.parameters ?? {}) as Record<string, unknown>, !!sourceClientId, args.sharedSettings === true)
    }
    if (method === 'command-line') {
      let clientId = args.client ?? sourceClientId ?? focusedClientId ?? model.clients[0]?.id
      if (!clientId) throw new Error('Specify a client with -c CLIENT')
      let command = parseCommandLine(required(args, 'line'), state(String(clientId)))
      if (command.method === 'navigate') command.args = { ...command.args, waitUntil: 'none' }
      for (let key of AGENT_KEYS) if (args[key] !== undefined) command.args = { ...command.args, [key]: args[key] }
      return execute(command, sourceClientId)
    }
    if (method === 'settings.default-browser') {
      if (!sourceClientId) throw new Error('Trusted UI required')
      if (!app.isPackaged) throw new Error('Use the installed bmux app to set the default browser')
      let http = app.setAsDefaultProtocolClient('http')
      let https = app.setAsDefaultProtocolClient('https')
      if (!http || !https) throw new Error('Could not set bmux as default. Choose bmux in System Settings > Desktop & Dock > Default web browser.')
      return { requested: true }
    }
    if (method === 'settings.reload') { configuration?.reload(); if (configuration?.error) throw new Error(configuration.error); return { path: configuration?.path } }
    if (method === 'settings.set') {
      if (!sourceClientId) throw new Error('Trusted UI required')
      if (!configuration) throw new Error('Configuration is not ready')
      let key = required(args, 'key')
      if (key === 'scrolling') {
        let next = parseScrolling(args.value)
        configuration.update(['scrolling'], next)
        return next
      }
      if (key === 'agentFeedback') {
        let next = parseAgentFeedback(args.value)
        configuration.updateMany(Object.entries(next).map(([key, value]) => [['agentFeedback', key], value]))
        return next
      }
      let allowed = new Set(['browseRecording.enabled', 'browseRecording.manual', 'scrolling.enabled', 'scrolling.randomize', 'scrolling.overshoot', 'remotePreviews.updates', 'remotePreviews.saveLocally', 'accessibility', 'statusBar', 'showBuildId', 'showTabCloseButtons', 'sound', 'showDarkModeButton', 'vimEditing', 'labs.pageMotions', 'searchApps.normal', 'searchApps.private', 'memory.lazyRestore', 'memory.idleUnloadMinutes', 'memory.maxLoadedBackgroundPages', 'clickMode.enabled', 'clickMode.doubleTapModifier', 'keyboard.prefix'])
      if (!allowed.has(key)) throw new Error('Unknown setting')
      configuration.update(key.split('.'), args.value)
      return { key, value: args.value }
    }
    if (method === 'scroll') {
      let tabId = required(args, 'tab'); await ensureLiveTab(tabId)
      if (sourceClientId || remoteActor.getStore() || humanInput.getStore()) await scrollTab(tabId, required(args, 'action'))
      else {
        let metrics = await cdp(tabId, 'Runtime.evaluate', { expression: '({width:innerWidth,height:innerHeight,y:scrollY,heightFull:document.scrollingElement?.scrollHeight ?? innerHeight})', returnByValue: true }, undefined, true)
        let { width, height, y, heightFull } = metrics.result.value
        await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseWheel', ...agentScrollParams(required(args, 'action'), width, height, y, heightFull) }, undefined, false, true, args.scrolling)
      }
      return { pane: tabId }
    }
    if (method === 'settings.open') { if (!configuration) throw new Error('Configuration is not ready'); let error = await shell.openPath(configuration.path); if (error) throw new Error(error); return { path: configuration.path } }
    if (method === 'focus-ui') {
      if (!sourceClientId) throw new Error('Trusted UI required')
      if (permissionFocusTarget?.clientId === sourceClientId) permissionFocusTarget = undefined
      let owner = clients.get(sourceClientId)
      if (owner) owner.pendingPageFocus = undefined
      let chrome = typeof args.pane === 'string' ? owner?.floats.get(args.pane) ?? owner?.chrome : owner?.chrome
      if (sourceClientId === focusedClientId && owner?.window.isFocused()) chrome?.webContents.focus()
      return null
    }
    if (method === 'focus-page') {
      let client = resolve(model.clients, args.client, 'Client')
      await visualQueue
      let live = client.paneId ? tabs.get(paneById(model, client.paneId).pane.id) : undefined
      if (client.id === focusedClientId) {
        let owner = clients.get(client.id)!
        if (live?.parent === owner.window) { owner.pendingPageFocus = undefined; live.contents.focus() }
        else {
          owner.pendingPageFocus = client.paneId ?? undefined
          owner.chrome.webContents.focus()
        }
      }
      return null
    }
    if (method === 'click-mode') {
      let clientId = typeof args.client === 'string' ? args.client : sourceClientId
      if (!clientId || clientId !== focusedClientId) throw new Error('Click mode requires the focused client')
      return { active: await activateClickMode(clientId) }
    }
    if (method === 'input.capabilities') return { human: true }
    if (method === 'state' || method === 'status') return state()
    if (method === 'client.tooltip') {
      if (!sourceClientId) throw new Error('Trusted UI required')
      let live = clients.get(sourceClientId)
      if (!live) return null
      if (!args.visible) { live.tabTooltip.setVisible(false); return null }
      let client = resolve(model.clients, sourceClientId, 'Client')
      let session = resolve(model.sessions, client.sessionId, 'Session')
      let window = resolve(session.windows, args.window, 'Window')
      let text = window.name
      let bounds = live.window.getContentBounds()
      let width = Math.min(800, bounds.width - 16, Math.max(32, Math.ceil(Number(args.width) || 32)))
      let x = Math.max(8, Math.min(bounds.width - width - 8, Math.round(Number(args.x) || 0)))
      let y = Math.max(0, Math.min(bounds.height - 28, Number(args.y) || 0))
      live.tabTooltip.setBounds({ x: Math.round(x), y: Math.round(y), width: Math.ceil(width), height: 28 })
      live.tabTooltip.webContents.send('link-preview', text)
      live.window.contentView.addChildView(live.tabTooltip)
      live.tabTooltip.setVisible(true)
      return null
    }
    if (method === 'client.overlay') {
      let client = resolve(model.clients, args.client, 'Client')
      if (args.visible) {
        let owner = clients.get(client.id)
        if (owner) { owner.pendingPageFocus = undefined; owner.tabTooltip.setVisible(false) }
        overlays.add(client.id)
      }
      else overlays.delete(client.id)
      if (args.visible && args.keepPages === true) pageOverlays.add(client.id)
      else pageOverlays.delete(client.id)
      await scheduleVisuals(); return { visible: !!args.visible }
    }
    if (method === 'list-sessions') return model.sessions.filter(session => !session.ephemeral)
    if (method === 'list-clients') return model.clients
    if (method === 'import-brave') {
      if (hostProxy) throw new Error('Profile import is unavailable on a managed proxy host')
      let imported = importBrave(model, args.source ? required(args, 'source') : braveDirectory())
      let stateFile = path.join(dataDirectory, 'state.json')
      if (fsSync.existsSync(stateFile)) fsSync.copyFileSync(stateFile, path.join(dataDirectory, `state.before-brave-${Date.now()}.json`), fsSync.constants.COPYFILE_EXCL)
      if (fsSync.existsSync(bookmarkFile)) fsSync.copyFileSync(bookmarkFile, path.join(path.dirname(bookmarkFile), `bookmarks.before-brave-${Date.now()}.yaml`), fsSync.constants.COPYFILE_EXCL)
      writeModel(dataDirectory, imported.model, bookmarkFile)
      // Live WebContents callbacks retain these objects. Preserve their identity.
      for (let importedProfile of imported.model.profiles) {
        let existing = model.profiles.find(profile => profile.id === importedProfile.id)
        if (existing) Object.assign(existing, importedProfile)
        else model.profiles.push(importedProfile)
      }
      for (let importedSession of imported.model.sessions) if (!model.sessions.some(session => session.id === importedSession.id)) model.sessions.push(importedSession)
      changed(); await visualQueue
      return { profiles: imported.profiles, bookmarks: imported.profiles.reduce((sum, profile) => sum + profile.bookmarks, 0) }
    }
    if (method === 'fingerprint.list') return fingerprints.profiles()
    if (method === 'fingerprint.save' || method === 'fingerprint.import') {
      let value = method === 'fingerprint.import' ? parseFingerprint(args.fingerprint)
        : captureFingerprint(paneById(model,required(args,'pane')),required(args,'name'),typeof args.id === 'string' ? args.id : undefined)
      if (value.proxy) value.proxy = parseProfileProxy(value.proxy)
      if (args.expected !== undefined && args.expected !== JSON.stringify(fingerprints.find(value.id))) throw new Error('Fingerprint changed. Reload it or save a copy.')
      fingerprints.update(value.id,value)
      for (let profile of model.profiles) if (profile.fingerprintLock?.scope === fingerprints.scope() && profile.fingerprintLock.value.id === value.id) profile.fingerprintLock.value = value
      save()
      return value
    }
    if (method === 'fingerprint.discard') {
      if (!sourceClientId) throw new Error('Trusted UI required')
      fingerprints.discard(required(args,'fingerprint')); return true
    }
    if (method === 'fingerprint.export') return parseFingerprint(resolve(fingerprints.profiles(),args.fingerprint,'Fingerprint'))
    if (method === 'fingerprint.delete') {
      let value = resolve(fingerprints.profiles(),args.fingerprint,'Fingerprint')
      fingerprints.update(value.id,null); return { deleted:value.id }
    }
    if (['fingerprint.apply','fingerprint.lock','fingerprint.unlock','fingerprint.apply-existing'].includes(method)) {
      if (!sourceClientId) throw new Error('Trusted UI required')
      let target = paneById(model,required(args,'pane'))
      let profile = resolve(model.profiles,target.pane.profileId,'Profile')
      if (method === 'fingerprint.unlock') { delete profile.fingerprintLock; save(); return true }
      let lock = args.locked === true ? profileFingerprint(profile) : { scope:fingerprints.scope(), value:resolve(fingerprints.profiles(),args.fingerprint,'Fingerprint') }
      if (!lock) throw new Error('Choose a fingerprint profile')
      if (method === 'fingerprint.apply-existing') {
        let outcomes = { applied:0, skipped:0 }
        for (let item of walkPanes(model)) {
          let assigned = item.pane.fingerprint
          let inherited = resolve(model.profiles,item.pane.profileId,'Profile').fingerprintLock
          if (![assigned && { scope:assigned.scope,id:assigned.id },inherited && { scope:inherited.scope,id:inherited.value.id }].some(ref => ref?.scope === lock.scope && ref.id === lock.value.id)) continue
          if (fingerprintSettings(captureFingerprint(item)) === fingerprintSettings(lock.value)) continue
          try { await applyFingerprint(item,lock); outcomes.applied++ }
          catch { outcomes.skipped++ }
        }
        return outcomes
      }
      return applyFingerprint(target,lock,undefined,undefined,method === 'fingerprint.lock' ? () => { profile.fingerprintLock = structuredClone(lock) } : undefined)
    }
    if (method === 'profile.list') return model.profiles
    if (method === 'profile.create') {
      let name = required(args, 'name')
      if (model.profiles.some(profile => profile.name === name)) throw new Error('Profile name already exists')
      let profile = { id: id('profile'), name, background: args.background === true, ...(hostProxy ? { proxy: hostProxy } : {}) }
      model.profiles.push(profile); save(); return profile
    }
    if (method === 'profile.delete') {
      let profile = resolve(model.profiles, required(args, 'profile'), 'Profile')
      if (args.confirm !== true) throw new Error('Deleting a profile erases its browsing data; pass --confirm')
      removeProfile(model, profile.id); save()
      let connectionIds = new Set([profile.id, ...(profile.connections ?? []).map(connection => connection.id)])
      await Promise.all([...connectionIds].map(async connectionId => {
        let browser = electronSession.fromPartition(`persist:${connectionId}`)
        await browser.clearStorageData(); await browser.clearCache()
        proxyCredentials.set(connectionId)
        proxyRecovery.cancel(connectionId)
        delete profileProxyTests[connectionId]; delete profileProxyFailures[connectionId]
      }))
      return profile
    }
    if (method === 'profile.rename') {
      let profile = resolve(model.profiles, args.profile, 'Profile')
      let name = required(args, 'name')
      if (model.profiles.some(item => item.id !== profile.id && item.name === name)) throw new Error('Profile name already exists')
      profile.name = name; save(); return profile
    }
    if (method === 'profile.proxy.username') {
      if (!sourceClientId) throw new Error('Trusted UI required')
      let profile = connectionProfile(model, String(args.profile))
      return { username: profile.proxy?.authenticated ? proxyCredentials.get(profile.id)?.username ?? '' : '' }
    }
    if (method === 'profile.proxy.set') {
      if (hostProxy) throw new Error('Host proxy is required')
      if (!sourceClientId) throw new Error('Trusted UI required')
      let profile = resolve(model.profiles, args.profile, 'Profile')
      let { proxy, replacement } = proxySettings(args, profile)
      return saveDefaultConnection(profile, proxy, replacement)
    }
    if (method === 'pane.proxy.set') {
      if (hostProxy) throw new Error('Host proxy is required')
      if (!sourceClientId) throw new Error('Trusted UI required')
      let { pane } = paneById(model, required(args, 'pane'))
      let profile = resolve(model.profiles, args.profile, 'Profile')
      if (pane.profileId !== profile.id) throw new Error('Pane profile changed')
      let { proxy, replacement } = proxySettings(args, profile)
      let connectionId = saveConnection(profile, proxy, replacement, paneConnectionId(pane))
      if (paneConnectionId(pane) === connectionId) return pane
      disposeTab(pane.id)
      pane.connectionId = connectionId
      changed(); await visualQueue
      return pane
    }
    if (method === 'profile.proxy.clear') {
      if (hostProxy) throw new Error('Host proxy is required')
      if (!sourceClientId) throw new Error('Trusted UI required')
      return saveDefaultConnection(resolve(model.profiles, args.profile, 'Profile'))
    }
    if (method === 'profile.proxy.retry') {
      if (!sourceClientId) throw new Error('Trusted UI required')
      let profile = connectionProfile(model, required(args, 'profile'))
      if (!profile.proxy || !profileProxyFailures[profile.id]) return
      await proxyRecovery.retry(profile.id)
      return { recovered: !profileProxyFailures[profile.id] }
    }
    if (method === 'profile.proxy.test') {
      if (!sourceClientId) throw new Error('Trusted UI required')
      let profile = resolve(model.profiles, args.profile, 'Profile')
      let connectionId = defaultConnectionId(profile)
      let proxy = hostProxy ?? profile.proxy
      let credentials = proxy?.authenticated ? proxyCredentials.get(connectionId) : undefined
      let saved = true
      if (args.host !== undefined && !hostProxy) {
        let draft = proxySettings(args, profile)
        saved = JSON.stringify(draft.proxy) === JSON.stringify(proxy) && (!draft.proxy.authenticated || draft.replacement?.username === credentials?.username && draft.replacement?.password === credentials?.password)
        proxy = draft.proxy; credentials = draft.replacement
      }
      if (!proxy) throw new Error('Configure a proxy first')
      if (saved) { delete profileProxyTests[connectionId]; publish() }
      // A paused pane waits for successful verification, so tests must not await its readiness.
      let probeId = id('profile')
      try {
        let relay = await proxyRelays.create(probeId, proxy, credentials)
        let result = await testProxyRelay(relay, process.env.BMUX_PROXY_TEST_URL ?? 'https://ipwho.is/')
        if (saved) {
          if (blockedProfileNetworks.has(connectionId) && !appliedProfileProxies.has(connectionId)) await applyProfileNetwork(connectionId)
          acceptProfileProxyTest(connectionId, result)
        }
        return result
      } finally { await proxyRelays.close(probeId) }
    }
    if (method === 'profile.device.set') {
      if (!sourceClientId) throw new Error('Trusted UI required')
      let { pane, session } = paneById(model, required(args, 'pane'))
      if (pane.profileId !== required(args, 'profile')) throw new Error('Pane profile changed')
      let device = parseDevicePersona(args.device)
      let changed = JSON.stringify(pane.device) !== JSON.stringify(device)
      pane.device = device
      if (args.newPanes === true) session.device = device
      else delete session.device
      if (!changed) { save(); return pane }
      previewCache.remove(pane.id)
      disposeTab(pane.id)
      save(); await scheduleVisuals()
      let live = tabs.get(pane.id)
      await live?.ready
      await live?.initialNavigation?.catch(() => undefined)
      if (live) live.initialNavigation = undefined
      return pane
    }
    if (method === 'profile.device.clear') {
      if (!sourceClientId) throw new Error('Trusted UI required')
      let { pane, session } = paneById(model, required(args, 'pane'))
      if (pane.profileId !== required(args, 'profile')) throw new Error('Pane profile changed')
      delete pane.device
      delete session.device
      previewCache.remove(pane.id)
      disposeTab(pane.id)
      save(); await scheduleVisuals()
      let live = tabs.get(pane.id)
      await live?.ready
      await live?.initialNavigation?.catch(() => undefined)
      if (live) live.initialNavigation = undefined
      return pane
    }
    if (method === 'profile.cache.status') {
      if (!sourceClientId) throw new Error('Trusted UI required')
      let profile = resolve(model.profiles, args.profile, 'Profile')
      let bytes = (await Promise.all(profileCacheSessions(profile.id).sessions.map(browser => browser.getCacheSize()))).reduce((sum, size) => sum + size, 0), limit = 256 * 1024 * 1024
      profileCaches = { ...profileCaches, [profile.id]: { bytes, limit, checkedAt: Date.now() } }; publish()
      return profileCaches[profile.id]
    }
    if (method === 'profile.cache.clear') {
      if (!sourceClientId) throw new Error('Trusted UI required')
      let profile = resolve(model.profiles, args.profile, 'Profile')
      await Promise.all(profileCacheSessions(profile.id).sessions.map(browser => browser.clearCache()))
      lastCacheChecks.set(profile.id, Date.now())
      profileCaches = { ...profileCaches, [profile.id]: { bytes: 0, limit: 256 * 1024 * 1024, checkedAt: Date.now() } }; publish()
      return profileCaches[profile.id]
    }
    if (method === 'new-session') {
      if (args.private !== undefined && typeof args.private !== 'boolean') throw new Error('private must be a boolean')
      let prefix = args.private === true ? 'private' : 'session'
      let number = 1
      while (model.sessions.some(session => !session.ephemeral && session.name === `${prefix}-${number}`)) number++
      let name = args.name === undefined ? `${prefix}-${number}` : required(args, 'name')
      if (model.sessions.some(session => !session.ephemeral && session.name === name)) throw new Error('Session name already exists')
      let restoredProfile = args.name === undefined ? undefined : model.closedSessionProfiles?.[name]
      let profile = resolve(model.profiles, args.profile ?? (args.private === true ? 'default' : restoredProfile ?? model.newSessionProfileId ?? 'default'), 'Profile')
      let session = newSession(name, profile.id, args.private === true, model)
      if (args.muted === true) session.windows[0].panes[0].muted = true
      initializeFingerprint(session.windows[0],session.windows[0].panes[0])
      updateAgentInfo(session.windows[0].panes[0], args)
      if (args.profile !== undefined) session.profileExplicit = true
      model.sessions.push(session)
      if (args.client) { let client = resolve(model.clients, args.client, 'Client'); client.sessionId = session.id; client.windowId = session.windows[0].id; client.paneId = session.windows[0].panes[0].id }
      changed(); await visualQueue; return session
    }
    if (method === 'session.profile.set') {
      let session = resolve(model.sessions, args.session, 'Session')
      let profile = resolve(model.profiles, args.profile, 'Profile')
      let panes = reassignablePanes(session)
      session.profileExplicit = true
      if (session.defaultProfileId === profile.id) { save(); return session }
      for (let pane of panes ?? []) { disposeTab(pane.id); pane.profileId = profile.id; pane.connectionId = profile.connectionId }
      session.defaultProfileId = profile.id
      changed(); await visualQueue; return session
    }
    if (method === 'session.new-profile.set') {
      let profile = resolve(model.profiles, args.profile, 'Profile')
      model.newSessionProfileId = profile.id
      save(); return profile
    }
    if (method === 'session.move') {
      let session = reorderSession(model, args.session, args.target, args.position)
      save(); return session
    }
    if (method === 'session.reorder') {
      let session = resolve(model.sessions, args.session, 'Session')
      if (args.direction !== 'up' && args.direction !== 'down') throw new Error('Session direction must be up or down')
      let target = model.sessions[model.sessions.indexOf(session) + (args.direction === 'up' ? -1 : 1)]
      if (target) reorderSession(model, session.id, target.id, args.direction === 'up' ? 'before' : 'after')
      save(); return session
    }
    if (method === 'pane.profile.set') {
      let { pane, session } = paneById(model, args.pane)
      let profile = resolve(model.profiles, args.profile, 'Profile')
      if (session.private) throw new Error('Private pane profiles cannot be changed')
      if (!paneIsUnvisited(pane) && args.reload !== true) throw new Error('Changing this pane profile requires reload: true')
      if (pane.profileId === profile.id) return pane
      disposeTab(pane.id)
      pane.profileId = profile.id
      pane.connectionId = profile.connectionId
      changed(); await visualQueue; return pane
    }
    if (method === 'rename-session') {
      let session = resolve(model.sessions, args.session, 'Session')
      let name = required(args, 'name')
      if (model.sessions.some(item => item.id !== session.id && item.name === name)) throw new Error('Session name already exists')
      let previousProfileId = !session.profileExplicit && !session.private ? model.closedSessionProfiles?.[name] : undefined
      let panes = previousProfileId && previousProfileId !== session.defaultProfileId ? reassignablePanes(session, true) : undefined
      if (panes) {
        disposeTab(panes[0].id)
        panes[0].profileId = previousProfileId!
        panes[0].connectionId = model.profiles.find(profile => profile.id === previousProfileId)?.connectionId
        session.defaultProfileId = previousProfileId!
      }
      session.name = name
      if (panes) { changed(); await visualQueue } else save()
      return session
    }
    if (method === 'kill-session') {
      let session = resolve(model.sessions, args.session, 'Session')
      if (sessionIsLocked(session)) throw new Error('Session contains a locked window; unlock it before closing')
      if (args.confirm !== true) throw new Error('Closing a session requires confirmation; pass --confirm')
      if (!(await closeTabsBeforeRemoval(session.windows.flatMap(window => window.panes.map(pane => pane.id))))) return { cancelled: session.id }
      if (sessionIsLocked(session)) throw new Error('Session contains a locked window; unlock it before closing')
      if (session.private) {
        closedTabs = closedTabs.filter(item => item.kind === 'window' ? item.sessionId !== session.id : !session.windows.some(window => window.id === item.windowId))
        for (let key of permissionGrants.keys()) if (key.startsWith(`private:${session.id}:`)) permissionGrants.delete(key)
      }
      let next = removeSession(model, session)
      changed(); await visualQueue
      if (session.private) await retirePrivateSession(session.id)
      return { closed: session.id, selected: next.id }
    }
    if (method === 'attach-session') return createClient(resolve(model.sessions, args.session ?? model.sessions[0].id, 'Session').id)
    if (method === 'detach-client') {
      let client = resolve(model.clients, args.client, 'Client'), owner = clients.get(client.id)
      if (!owner) return { detached: client.id }
      if (!owner.window.isDestroyed()) {
        let closed = new Promise<void>(resolve => owner.window.once('closed', resolve))
        owner.window.close()
        await closed
      }
      return { detached: client.id }
    }
    if (method === 'activate-client') {
      let client = resolve(model.clients, args.client, 'Client'), owner = clients.get(client.id)!
      // Re-activating a focused macOS window briefly resigns it and can drop input
      // or cancel a guarded plugin prompt. Preserve its current first responder.
      if (focusedClientId === client.id && owner.window.isFocused()) return client
      let pendingPane = owner.pendingPageFocus
      await app.dock?.show()
      // Reactivating an already-active app can restore its previous key window
      // after the requested client takes focus. Only activate from outside bmux.
      if (!BaseWindow.getFocusedWindow()) app.focus({ steal: true })
      owner.window.show()
      // AppKit can briefly make the requested window key and then restore the
      // previous key window, especially after another native window closes.
      // Wait for that restoration and retry so the RPC resolves on the window
      // the caller requested rather than during the transient focus event.
      await focusWindow(owner.window)
      if (!pendingPane || pendingPane !== client.paneId) owner.chrome.webContents.focus()
      return client
    }
    if (method === 'diagnostics') return { pid: process.pid, accessibilityFeatures: app.getAccessibilitySupportFeatures(), panes: tabs.size, visibleClients: clients.size, focusedClientId, capture: { error: frameCaptureError() ?? null, panes: [...tabs].filter(([, live]) => !live.disposed && !live.contents.isDestroyed()).map(([pane, live]) => ({ pane, contentsId: live.contents.id, crashed: live.contents.isCrashed(), bounds: live.view.getBounds() })) }, windows: [...clients].map(([id, live]) => ({ id, nativeId: live.window.id, focused: live.window.isFocused(), visible: live.window.isVisible() })), parkingWindows: [...hosts].filter(([, host]) => !host.isDestroyed()).map(([profile, host]) => ({ profile, nativeId: host.id, visible: host.isVisible(), panes: [...tabs].filter(([, live]) => live.parent === host).map(([pane]) => pane) })), filePickers: filePickers.snapshot(), processes: app.getAppMetrics() }
    if (method === 'switch-client') {
      let client = switchClient(model, { ...args, client: args.client ?? sourceClientId ?? focusedClientId ?? model.clients[0]?.id }, configuration?.keyboard ?? DEFAULT_KEYBOARD, requestPaneFocus)
      if (client.id === focusedClientId) { prefixUntil = 0; pendingSequence = undefined; pendingModifierShortcut = undefined }
      if (!model.sessions.find(session => session.id === client.sessionId)?.remote && args.keyTable === undefined) disconnectRemoteWorkspace(client.id)
      let window = paneById(model, client.paneId!).window
      if (client.paneId) raisePane(window, client.paneId)
      changed(); await visualQueue; return client
    }
    if (method === 'list-windows') return resolve(model.sessions, args.session, 'Session').windows
    if (method === 'list-panes') {
      let window = resolveWindow(model, args.window)
      return window.panes.map(pane => ({ ...pane, floating: window.floating?.find(item => item.paneId === pane.id) ?? null, runtimeState: !tabs.has(pane.id) ? 'unloaded' : (loading[pane.id] || tabs.get(pane.id)?.pendingNavigation ? 'loading' : 'live') }))
    }
    if (method === 'new-window') {
      let session = resolve(model.sessions, args.session, 'Session')
      let automaticName = args.name === undefined
      let window = newWindow(String(args.name ?? `window-${session.windows.length + 1}`), resolve(model.profiles, args.profile ?? session.defaultProfileId, 'Profile').id, automaticName, model)
      if (args.muted === true) window.panes[0].muted = true
      if (args._skipInitialAddress === true) window.panes[0].skipInitialAddress = true
      if (args._bookmarkSource) window.panes[0].bookmarkSource = args._bookmarkSource as { profileId: string; bookmarkId: string }
      updateAgentInfo(window.panes[0], args)
      if (!sourceClientId && args.url) automatedNavigations.set(window.panes[0].id, { paneId: window.panes[0].id, ...agentInfo(window.panes[0]) })
      if (session.device) window.panes[0].device = session.device
      initializeFingerprint(window,window.panes[0])
      if (args.url) {
        let tab = window.panes[0]
        tab.url = normalizeUrl(String(args.url), searchAppForSession(session))
        tab.title = tab.url
      }
      session.windows.push(window)
      if (args.client) { let client = resolve(model.clients, args.client, 'Client'); client.sessionId = session.id; client.windowId = window.id; client.paneId = window.panes[0].id }
      changed(); await visualQueue; return window
    }
    if (method === 'duplicate-window') {
      let original = resolve(model.sessions.flatMap(session => session.windows), args.window, 'Window')
      let session = resolve(model.sessions, model.sessions.find(item => item.windows.includes(original))?.id, 'Session')
      let copy = cloneWindow(original, model)
      for (let pane of copy.panes) initializeFingerprint(copy,pane)
      copy.name = `${original.name} copy`
      copy.automaticName = false
      session.windows.splice(session.windows.indexOf(original) + 1, 0, copy)
      if (args.client) {
        let client = resolve(model.clients, args.client, 'Client')
        client.sessionId = session.id; client.windowId = copy.id; client.paneId = copy.panes[0]?.id ?? null
      }
      changed(); await visualQueue; return copy
    }
    if (method === 'reopen-closed' || method === 'reopen-closed-tab') {
      let closed = closedTabs.at(-1)
      if (!closed) return null
      if (closed.kind === 'window') {
        let client = args.client ? resolve(model.clients, args.client, 'Client') : undefined
        let session = model.sessions.find(session => session.id === closed.sessionId)
          ?? (client ? resolve(model.sessions, client.sessionId, 'Session') : undefined)
        if (!session) throw new Error('No session available for the closed window')
        if (session.windows.some(window => window.number === closed.window.number)) delete closed.window.number
        reassignConflictingPaneIds(closed.window, model)
        session.windows.splice(Math.min(closed.index, session.windows.length), 0, closed.window)
        if (client) { client.sessionId = session.id; client.windowId = closed.window.id; client.paneId = closed.window.panes[0]?.id ?? null }
        closedTabs.pop()
        changed(); await visualQueue; return closed.window
      }
      let window = resolve(model.sessions.flatMap(session => session.windows), closed.windowId, 'Window')
      let session = model.sessions.find(session => session.windows.includes(window))!
      let sameLayout = window.panes.length === closed.remainingPaneIds.length && window.panes.every(pane => closed.remainingPaneIds.includes(pane.id))
      let restored = reassignConflictingPaneIds({ id: window.id, name: window.name, panes: [closed.pane], layout: closed.layout, floating: closed.floating }, model)
      closed.layout = restored.layout; closed.floating = restored.floating
      window.panes.splice(Math.min(closed.index, window.panes.length), 0, closed.pane)
      if (sameLayout) { window.layout = closed.layout; window.floating = closed.floating }
      else window.layout = splitLayout(window.layout, window.panes.find(pane => pane.id !== closed.pane.id)?.id ?? '', closed.pane.id, 'horizontal')
      if (args.client) { let client = resolve(model.clients, args.client, 'Client'); client.sessionId = session.id; client.windowId = window.id; client.paneId = closed.pane.id }
      closedTabs.pop()
      changed(); await visualQueue; return closed.pane
    }
    if (method === 'toggle-window-pin') {
      let window = toggleWindowPin(model, args.window)
      changed(); await visualQueue; return window
    }
    if (method === 'viewport.pan-mode') {
      let pane = paneById(model, args.pane).pane
      setViewportPanMode(pane.id, args.enabled === true && !!fixedViewport(pane.id))
      return viewportPanModes.has(pane.id)
    }
    if (method === 'viewport.zoom-wheel') {
      let pane = paneById(model, args.pane).pane
      if (fixedViewport(pane.id)) zoomViewport(pane.id, Number(args.delta))
      return { factor: pane.zoom }
    }
    if (method === 'lock-viewport' || method === 'unlock-viewport') {
      let window = resolveWindow(model, args.window)
      let explicit = args.width !== undefined || args.height !== undefined
      let size = explicit ? { width: Number(args.width), height: Number(args.height) } : undefined
      if (size && (!Number.isSafeInteger(size.width) || !Number.isSafeInteger(size.height) || size.width < 1 || size.height < 1 || size.width > 16384 || size.height > 16384)) throw new Error('Provide both --width and --height as integers from 1 to 16384')
      if (method === 'unlock-viewport') { delete window.lockedViewports; for (let pane of window.panes) viewportPanModes.delete(pane.id) }
      else if (size) window.lockedViewports = Object.fromEntries(window.panes.map(pane => [pane.id, { ...size }]))
      else if (!window.lockedViewports) {
        let client = model.clients.find(client => client.id === (sourceClientId ?? args.client) && client.windowId === window.id)
        let owner = client && clients.get(client.id)
        window.lockedViewports = Object.fromEntries(window.panes.flatMap(pane => {
          // A prompt can move the native page to another client while it is open.
          let reported = (client && floatBounds(client, pane.id)) ?? owner?.bounds.find(bounds => bounds.paneId === pane.id)
          let bounds = fixedViewport(pane.id) ?? (reported ? pane.device ? fittedDeviceBounds(reported, pane.device) : reported : tabs.get(pane.id)?.view.getBounds())
          return bounds ? [[pane.id, { width: Math.max(1, Math.round(bounds.width)), height: Math.max(1, Math.round(bounds.height)) }]] : []
        }))
      }
      // A released lock returns to client sizing, including after a remote lease.
      for (let pane of window.panes) remoteSizes.delete(pane.id)
      changed(); await visualQueue; return window
    }
    if (method === 'lock-window' || method === 'unlock-window') {
      let window = resolveWindow(model, args.window)
      window.locked = method === 'lock-window'
      save(); return window
    }
    if (method === 'rename-window') { let window = resolve(model.sessions.flatMap(session => session.windows), args.window, 'Window'); window.name = required(args, 'name'); window.automaticName = false; save(); return window }
    if (method === 'move-window') {
      let window = moveWindow(model, args)
      changed(); await visualQueue; return window
    }
    if (method === 'renumber-windows') {
      let windows = renumberWindows(resolve(model.sessions, args.session, 'Session'))
      changed(); await visualQueue; return windows
    }
    if (method === 'reorder-window') {
      let client = resolve(model.clients, args.client, 'Client')
      let session = resolve(model.sessions, client.sessionId, 'Session')
      let window = resolve(session.windows, args.window, 'Window')
      let target = resolve(session.windows, args.target, 'Window')
      let position = args.position
      if (position !== 'before' && position !== 'after') throw new Error('Window position must be before or after')
      let sourceIndex = session.windows.indexOf(window)
      let destination = session.windows.indexOf(target) + (position === 'after' ? 1 : 0)
      if (sourceIndex < destination) destination--
      if (sourceIndex === destination) return window
      session.windows.splice(sourceIndex, 1)
      session.windows.splice(destination, 0, window)
      changed(); await visualQueue; return window
    }
    if (method === 'swap-window') {
      if (args.destination !== undefined) {
        let window = swapWindows(model, args)
        changed(); await visualQueue; return window
      }
      let client = resolve(model.clients, args.client, 'Client')
      let session = resolve(model.sessions, client.sessionId, 'Session')
      let index = session.windows.findIndex(window => window.id === client.windowId)
      let direction = Number(args.direction)
      if (![-1, 1].includes(direction)) throw new Error('Window direction must be -1 or 1')
      let group = session.windows.filter(window => !!window.pinned === !!session.windows[index].pinned)
      let groupIndex = group.indexOf(session.windows[index])
      let destination = session.windows.indexOf(group[(groupIndex + direction + group.length) % group.length])
      if (destination === index) return session.windows[index]
      let [window] = session.windows.splice(index, 1)
      session.windows.splice(destination, 0, window)
      changed(); await visualQueue; return window
    }
    if (method === 'window-history') {
      let client = resolve(model.clients, args.client, 'Client')
      let window = navigateWindowHistory(model, client, Number(args.direction) < 0 ? -1 : 1)
      if (window) {
        selectClientWindow(client, model.sessions.find(session => session.windows.includes(window))!, window, false)
        changed(); await visualQueue
      }
      return client
    }
    if (method === 'select-window' || method === 'cycle-window') {
      let client = resolve(model.clients, args.client, 'Client')
      let session = resolve(model.sessions, client.sessionId, 'Session')
      let index = session.windows.findIndex(window => window.id === client.windowId)
      let window = method === 'select-window' ? resolve(model.sessions.flatMap(session => session.windows), args.window, 'Window') : session.windows[(index + Number(args.direction ?? 1) + session.windows.length) % session.windows.length]
      selectClientWindow(client, model.sessions.find(session => session.windows.includes(window))!, window)
      changed(); await visualQueue; return client
    }
    if (method === 'select-pane' || method === 'cycle-pane' || method === 'select-pane-direction') {
      let client = resolve(model.clients, args.client, 'Client')
      let previousPaneId = client.paneId
      let window = method === 'select-pane' ? paneById(model, args.pane).window : resolve(resolve(model.sessions, client.sessionId, 'Session').windows, client.windowId, 'Window')
      let index = window.panes.findIndex(pane => pane.id === client.paneId)
      if (method === 'select-pane') { client.sessionId = model.sessions.find(session => session.windows.includes(window))!.id; client.windowId = window.id; client.paneId = resolve(window.panes, args.pane, 'Pane').id }
      else if (method === 'cycle-pane') client.paneId = window.panes[(index + 1) % window.panes.length]?.id ?? null
      else {
        let direction = required(args, 'direction')
        if (!['left', 'right', 'up', 'down'].includes(direction)) throw new Error(`Unknown pane direction: ${direction}`)
        let rectangles = window.floating?.length && !client.zoomedPaneId ? window.panes.flatMap(pane => {
          let bounds = floatBounds(client, pane.id) ?? clients.get(client.id)?.bounds.find(bounds => bounds.paneId === pane.id)
          return bounds ? [{ ...bounds, paneId: pane.id }] : []
        }) : undefined
        client.paneId = paneInDirection(window.layout, client.paneId ?? '', direction as 'left' | 'right' | 'up' | 'down', rectangles) ?? client.paneId
      }
      // A repeated shortcut at a layout edge must not cancel a pending move.
      if (client.paneId && !model.sessions.some(session => session.remote && session.windows.includes(window))) raisePane(window, client.paneId)
      if (client.paneId !== previousPaneId && pointerTarget?.clientId === client.id) pointerTarget = undefined
      if (client.zoomedPaneId) client.zoomedPaneId = client.paneId
      if (client.id === focusedClientId && client.paneId && args.focus !== false) {
        let pane = paneById(model, client.paneId).pane
        let live = tabs.get(pane.id), owner = clients.get(client.id)!
        if (live?.parent === owner.window) live.contents.focus()
        else owner.chrome.webContents.focus()
        if (args.movePointer === true && client.paneId !== previousPaneId) pointerTarget = { clientId: client.id, paneId: client.paneId, expires: Date.now() + 1000, origin: screen.getCursorScreenPoint() }
      }
      repairClients(); save(); void scheduleVisuals(); return client
    }
    if (method === 'select-layout' || method === 'maximize-pane') {
      let parent = args.pane ? paneById(model, args.pane) : undefined
      let window = parent?.window ?? resolve(model.sessions.flatMap(session => session.windows), args.window, 'Window')
      if (method === 'select-layout') {
        if (!['tiled', 'even-horizontal', 'even-vertical'].includes(String(args.layout))) throw new Error('Use tiled, even-horizontal, or even-vertical')
        window.layout = arrangePanes(window.layout, args.layout as PaneLayout)
      } else {
        if (!['width', 'height'].includes(String(args.dimension))) throw new Error('Use width or height')
        let placement = window.floating?.find(item => item.paneId === args.pane)
        if (placement) {
          let client = resolve(model.clients, args.client, 'Client')
          if (args.dimension === 'width') { placement.width = client.width * .95; placement.x = Math.max(0, Math.min(placement.x, client.width - placement.width)) }
          else { let height = client.height - 28; placement.height = height * .95; placement.y = Math.max(0, Math.min(placement.y, height - placement.height)) }
        } else window.layout = maximizePane(window.layout, String(args.pane), args.dimension === 'width' ? 'horizontal' : 'vertical')
      }
      for (let client of model.clients) if (client.windowId === window.id) client.zoomedPaneId = null
      changed(); await visualQueue; return window.layout
    }
    if (method === 'toggle-pane-zoom') {
      let client = resolve(model.clients, args.client, 'Client')
      client.zoomedPaneId = client.zoomedPaneId ? null : client.paneId
      changed(); await visualQueue; return client
    }
    if (method === 'break-pane' && args.floating !== true) {
      let parent = paneById(model, args.pane)
      if (parent.window.panes.length === 1 && args.session === undefined) throw new Error('Pane is already the only pane in its window')
      return execute({ method: 'move-pane', args: { ...args, session: args.session ?? parent.session.id } })
    }
    if (method === 'swap-pane' || method === 'rotate-window') {
      let result = method === 'swap-pane' ? swapPanes(model, args) : rotatePanes(model, args)
      changed(); await visualQueue; return result
    }
    if (method === 'new-pane' || method === 'break-pane') {
      let parent = args.pane ? paneById(model, args.pane) : undefined
      let window = parent?.window ?? resolve(model.sessions.flatMap(session => session.windows), args.window, 'Window')
      let client = model.clients.find(client => client.id === args.client) ?? model.clients.find(client => client.windowId === window.id)
      let session = parent?.session ?? model.sessions.find(session => session.windows.includes(window))!
      if (method === 'break-pane' && !parent) throw new Error('Use break-pane with a pane')
      let pane = method === 'break-pane' ? parent!.pane : newPane(resolve(model.profiles, args.profile ?? session.defaultProfileId, 'Profile').id, args.url ? normalizeUrl(String(args.url), searchAppForSession(session)) : undefined, model)
      if (method === 'new-pane') updateAgentInfo(pane, args)
      if (method === 'new-pane' && !sourceClientId && args.url) automatedNavigations.set(pane.id, { paneId: pane.id, ...agentInfo(pane) })
      if (method === 'new-pane' && session.device) pane.device = session.device
      if (method === 'new-pane') { initializeFingerprint(window,pane); window.panes.push(pane) }
      if (args.link === true && parent) keepMotions(parent.pane.id, pane.id)
      liftPane(window, pane.id, client?.width ?? 1280, (client?.height ?? 850) - 28)
      if (args.client && args.background !== true) {
        let selected = resolve(model.clients, args.client, 'Client')
        selected.sessionId = session.id; selected.windowId = window.id; selected.paneId = pane.id; selected.zoomedPaneId = null
        // The page takes the keyboard as soon as it attaches, so keys typed while it loads never reach the page behind it.
        if (args.url && focusedClientId === selected.id) requestPaneFocus(selected.id, pane.id)
      }
      changed(); await visualQueue
      if (args.client && args.background !== true && focusedClientId === args.client) {
        let owner = clients.get(String(args.client)), page = tabs.get(pane.id)
        if (owner?.window.isFocused() && page?.parent === owner.window) page.contents.focus()
      }
      return pane
    }
    if (method === 'split-window') {
      let parent = args.pane ? paneById(model, args.pane) : undefined
      let window = parent?.window ?? resolve(model.sessions.flatMap(session => session.windows), args.window, 'Window')
      let session = parent?.session ?? model.sessions.find(session => session.windows.includes(window))!
      let pane = newPane(resolve(model.profiles, args.profile ?? session.defaultProfileId, 'Profile').id, args.url ? normalizeUrl(String(args.url), searchAppForSession(session)) : undefined, model)
      updateAgentInfo(pane, args)
      if (!sourceClientId && args.url) automatedNavigations.set(pane.id, { paneId: pane.id, ...agentInfo(pane) })
      if (session.device) pane.device = session.device
      initializeFingerprint(window,pane)
      if (args.link === true && parent) keepMotions(parent.pane.id, pane.id)
      let placement = parent && window.floating?.find(item => item.paneId === parent.pane.id)
      if (placement) { forgetPlacement(window, parent!.pane.id); dockPane(window, parent!.pane.id, placement) }
      window.layout = splitLayout(window.layout, parent?.pane.id ?? layoutPaneIds(window.layout)[0], pane.id, args.axis === 'vertical' ? 'vertical' : 'horizontal', args.before === true)
      window.panes.push(pane)
      if (args.client && args.background !== true) { let selected = resolve(model.clients, args.client, 'Client'); selected.sessionId = session.id; selected.windowId = window.id; selected.paneId = pane.id; selected.zoomedPaneId = null; if (args.url && focusedClientId === selected.id) requestPaneFocus(selected.id, pane.id) }
      changed(); await visualQueue; return pane
    }
    if (method === 'resize-pane') {
      if (args.pane) {
        let { window } = paneById(model, args.pane)
        let placement = window.floating?.find(item => item.paneId === args.pane)
        if (!placement) throw new Error('Pane is not floating')
        let width = Number(args.width ?? placement.width), height = Number(args.height ?? placement.height)
        if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw new Error('Dimensions must be positive numbers')
        Object.assign(placement, { width, height })
        changed(); await visualQueue; return placement
      }
      let window = resolve(model.sessions.flatMap(session => session.windows), args.window, 'Window')
      let ratio = Number(args.ratio)
      if (!Number.isFinite(ratio)) throw new Error('ratio must be numeric')
      window.layout = mapLayout(window.layout, node => node.kind === 'split' && node.id === args.split ? { ...node, ratio: Math.max(0.1, Math.min(0.9, ratio)) } : node)
      save(); return window.layout
    }
    if (method === 'move-pane' || method === 'join-pane') {
      let { session: fromSession, window: from, pane } = paneById(model, args.pane)
      let placement = from.floating?.find(item => item.paneId === pane.id)
      if (args.x !== undefined || args.y !== undefined) {
        if (!placement) throw new Error('Pane is not floating')
        let x = Number(args.x ?? placement.x), y = Number(args.y ?? placement.y)
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Coordinates must be numeric')
        Object.assign(placement, { x: Math.max(0, x), y: Math.max(0, y) })
        changed(); await visualQueue; return placement
      }
      let targetSession = args.session ? resolve(model.sessions, args.session, 'Session') : undefined
      let to = targetSession ? newWindow(from.panes.length === 1 ? from.name : `window-${targetSession.windows.length + 1}`, pane.profileId, from.panes.length === 1 ? from.automaticName : true, model)
        : args.destination ? paneById(model, args.destination).window : args.window ? resolve(model.sessions.flatMap(session => session.windows), args.window, 'Window') : from
      let destinationSession = targetSession ?? model.sessions.find(session => session.windows.includes(to))!
      checkSessionTransfer(fromSession, destinationSession)
      let destination = args.destination ? String(args.destination) : args.window ? selectedPane(state(String(args.client ?? focusedClientId ?? model.clients[0]?.id ?? '')), to).id : undefined
      if (placement && destination === pane.id) destination = undefined
      if (to === from && !placement && (!destination || destination === pane.id)) throw new Error('Source and destination panes must be different')
      if (destination && !layoutPaneIds(to.layout).includes(destination)) throw new Error('Destination must be a tiled pane')
      let position = targetSession ? insertionIndex(targetSession, args.position, args.before === true, args.after === true) : undefined
      forgetPlacement(from, pane.id)
      if (to !== from) {
        from.panes = from.panes.filter(item => item.id !== pane.id)
        if (targetSession) {
          to.panes = [pane]; to.layout = { kind: 'pane', paneId: pane.id }
          if (args.name !== undefined) { to.name = String(args.name); to.automaticName = false }
          else if (to.automaticName) updateAutomaticWindowName(to, pane.id)
          targetSession.windows.splice(position!, 0, to)
        } else to.panes.push(pane)
      }
      if (!targetSession) dockPane(to, pane.id, to === from ? placement : undefined, destination, args.axis === 'vertical' ? 'vertical' : args.axis === 'horizontal' ? 'horizontal' : undefined, args.before === undefined ? undefined : args.before === true)
      if (!from.panes.length) {
        fromSession.windows = fromSession.windows.filter(window => window !== from)
        if (!fromSession.windows.length) removeSession(model, fromSession)
      }
      if (args.client && args.background !== true) {
        let selected = resolve(model.clients, args.client, 'Client')
        selected.sessionId = model.sessions.find(session => session.windows.includes(to))!.id; selected.windowId = to.id; selected.paneId = pane.id; selected.zoomedPaneId = null
      }
      changed(); await visualQueue; return pane
    }
    if (method === 'kill-pane') {
      let { window, pane, session } = paneById(model, args.pane)
      if (window.panes.length === 1) {
        let result = await execute({ method: 'kill-window', args: { window: window.id, confirm: true } }) as { cancelled?: string }
        return result.cancelled ? { cancelled: pane.id } : { closed: pane.id }
      }
      if (!(await closeTabsBeforeRemoval([pane.id]))) return { cancelled: pane.id }
      if (!session.private && !session.ephemeral) {
        closedTabs.push({ kind: 'pane', windowId: window.id, index: window.panes.indexOf(pane), pane: structuredClone(pane), layout: structuredClone(window.layout), floating: structuredClone(window.floating), remainingPaneIds: window.panes.filter(item => item !== pane).map(item => item.id) })
        if (closedTabs.length > 25) closedTabs.shift()
      }
      forgetPlacement(window, pane.id); window.panes = window.panes.filter(item => item.id !== pane.id)
      changed(); await visualQueue; return { closed: pane.id }
    }
    if (method === 'kill-window') {
      let window = resolve(model.sessions.flatMap(session => session.windows), args.window, 'Window')
      if (window.locked) throw new Error('Window is locked; unlock it before closing')
      if (window.panes.length > 1 && args.confirm !== true) throw new Error('Window contains multiple panes; pass --confirm')
      if (!(await closeTabsBeforeRemoval(window.panes.map(pane => pane.id)))) return { cancelled: window.id }
      if (window.locked) throw new Error('Window is locked; unlock it before closing')
      let session = model.sessions.find(session => session.windows.includes(window))!
      if (!session.private && !session.ephemeral) {
        closedTabs.push({ kind: 'window', sessionId: session.id, index: session.windows.indexOf(window), window: structuredClone(window) })
        if (closedTabs.length > 25) closedTabs.shift()
      }
      session.windows = session.windows.filter(item => item !== window)
      if (!session.windows.length) {
        removeSession(model, session)
      }
      changed(); await visualQueue
      if (session.private && !session.windows.length) await retirePrivateSession(session.id)
      return { closed: window.id }
    }
    if (method === 'save-layout') {
      let name = required(args, 'name')
      let window = resolve(model.sessions.flatMap(session => session.windows), args.window, 'Window')
      if (model.sessions.some(session => session.private && session.windows.includes(window))) throw new Error('Private session layouts cannot be saved')
      let saved = { name, window: structuredClone(window) }
      model.layouts = [...model.layouts.filter(layout => layout.name !== name), saved]; save(); return saved
    }
    if (method === 'list-layouts') return model.layouts.map(layout => ({ name: layout.name, panes: layout.window.panes.length }))
    if (method === 'restore-layout') {
      if (args.confirm !== true) throw new Error('Restoring replaces this window’s pages; pass --confirm')
      let saved = model.layouts.find(layout => layout.name === args.name)
      if (!saved) throw new Error('Saved layout not found')
      let window = resolve(model.sessions.flatMap(session => session.windows), args.window, 'Window')
      if (!(await closeTabsBeforeRemoval(window.panes.map(pane => pane.id)))) return { cancelled: window.id }
      let replacement = cloneWindow(saved.window, model)
      for (let pane of replacement.panes) initializeFingerprint(replacement,pane)
      window.layout = replacement.layout; window.panes = replacement.panes; window.floating = replacement.floating; window.lockedViewports = replacement.lockedViewports
      changed(); await visualQueue; return window
    }
    if (method === 'tab.list') return walkPanes(model).filter(item => !args.pane || item.pane.id === args.pane).map(({ session, window, pane }) => ({ ...pane, paneId: pane.id, windowId: window.id, sessionId: session.id, active: model.clients.some(client => client.id === focusedClientId && client.windowId === window.id && client.paneId === pane.id), runtimeState: !tabs.has(pane.id) ? 'unloaded' : (loading[pane.id] || tabs.get(pane.id)?.pendingNavigation ? 'loading' : 'live') }))
    if (method === 'pane.keep-alive' || method === 'tab.keep-alive') {
      let { pane } = paneById(model, required(args, method === 'pane.keep-alive' ? 'pane' : 'tab'))
      if (typeof args.enabled !== 'boolean') throw new Error('enabled must be a boolean')
      pane.keepAlive = args.enabled
      if (pane.keepAlive) await ensureLiveTab(pane.id)
      save(); return { pane: pane.id, enabled: pane.keepAlive }
    }
    if (method === 'tab.create') {
      let { session, pane } = paneById(model, args.pane)
      let client = args.client === true ? focusedClientId : args.client
      let window = await execute({ method: 'new-window', args: { session: session.id, profile: pane.profileId, url: args.url, ...(client ? { client } : {}) } }, sourceClientId) as InternalWindow
      return window.panes[0]
    }
    if (method === 'tab.select') {
      let { pane, window } = paneById(model, args.tab)
      let client = args.client ?? focusedClientId
      if (client) await execute({ method: 'select-window', args: { client, window: window.id } })
      void ensureLiveTab(pane.id).catch(reportError)
      return pane
    }
    if (method === 'tab.close') {
      return execute({ method: 'kill-pane', args: { pane: required(args, 'tab') } })
    }
    if (method === 'permission.dismiss') {
      let owner = sourceClientId ? clients.get(sourceClientId) : undefined
      if (!owner) throw new Error('Trusted permission UI required')
      if (!Array.isArray(args.ids)) throw new Error('Permission IDs required')
      for (let requestId of args.ids) if (typeof requestId === 'string' && permissions.has(requestId)) owner.dismissedPermissions.add(requestId)
      publish(); return null
    }
    if (method === 'permission.visit') {
      if (!sourceClientId) throw new Error('Trusted permission UI required')
      let request = permissions.get(required(args, 'id'))
      if (!request) throw new Error('Permission request no longer exists')
      checkControl(method, { pane: request.paneId })
      let { session, window, pane } = paneById(model, request.paneId)
      let client = resolve(model.clients, sourceClientId, 'Client')
      if (request.mediaDevices) clients.get(client.id)?.dismissedPermissions.delete(request.id)
      client.sessionId = session.id; client.windowId = window.id; client.paneId = pane.id; client.zoomedPaneId = null
      raisePane(window, pane.id)
      if (pointerTarget?.clientId === client.id) pointerTarget = undefined
      if (client.id === focusedClientId) permissionFocusTarget = { clientId: client.id, paneId: pane.id }
      changed(); await visualQueue
      return { sessionId: session.id, windowId: window.id, paneId: pane.id }
    }
    if (method === 'permission.list') return state().permissions
    if (method === 'permission.media.prepare') {
      if (!sourceClientId || !clients.has(sourceClientId)) throw new Error('Trusted permission UI required')
      let { device } = args
      if (device !== 'audio' && device !== 'video') throw new Error('Invalid media device')
      return { allowed: (await authorizeMedia([device])).length === 0 }
    }
    if (method === 'permission.sound.set') {
      if (!sourceClientId || !clients.has(sourceClientId)) throw new Error('Trusted permission UI required')
      let tabId = required(args, 'tab'), live = tabs.get(tabId)
      let url = live && !live.disposed && !live.contents.isDestroyed() ? live.contents.getURL() : ''
      if (!pageOrigin(url) || pageOrigin(url) !== args.origin) throw new Error('Site changed')
      setSoundPermission(tabId, url, typeof args.allow === 'boolean' ? args.allow : undefined)
      for (let [id, page] of tabs) applySound(id, page)
      publish()
      return null
    }
    if (method === 'permission.media.reset' || method === 'permission.media.set') {
      if (!sourceClientId || !clients.has(sourceClientId)) throw new Error('Trusted permission UI required')
      let tabId = required(args, 'tab')
      let { pane, session } = tabById(model, tabId)
      let live = tabs.get(tabId)
      let origin = live && !live.disposed && !live.contents.isDestroyed() ? pageOrigin(live.contents.getURL()) : ''
      if (!live || !origin || origin !== args.origin) throw new Error('Site changed')
      let key = `${permissionScope(pane.profileId, session.private ? session.id : undefined)}|${origin}|media`
      if (method === 'permission.media.set') {
        let { device } = args, allowed = args.allow === true
        if (device !== 'audio' && device !== 'video') throw new Error('Invalid media device')
        let assertCurrentSite = () => {
          let client = model.clients.find(client => client.id === sourceClientId)
          if (client?.paneId !== tabId || tabs.get(tabId) !== live || live.disposed || live.contents.isDestroyed() || pageOrigin(live.pendingUrl ?? live.contents.getURL()) !== origin) throw new Error('Site changed')
        }
        assertCurrentSite()
        let blocked = allowed ? await authorizeMedia([device]) : []
        assertCurrentSite()
        if (blocked.length) return { allowed: false, blocked }
        permissionGrants.set(`${key}:${device}`, allowed)
        let pending = pendingMediaPermission(tabId, origin)
        if (pending?.mediaDevices?.includes(device)) {
          if (!allowed) answerPermission(pending, false)
          else {
            let remaining = pending.mediaDevices.filter(device => !mediaAllowed(key, device))
            if (remaining.length) pending.mediaDevices = remaining
            else answerPermission(pending, true)
          }
        }
        if (!session.private) savePermissionGrants()
        publish()
        return { allowed }
      }
      for (let name of [key, `${key}:audio`, `${key}:video`]) permissionGrants.delete(name)
      if (!session.private) savePermissionGrants()
      live.contents.reload()
      publish()
      return null
    }
    if (method === 'permission.respond') {
      let request = permissions.get(required(args, 'id'))
      if (!request) throw new Error('Permission request no longer exists')
      let allowed = args.allow === true
      let grantKey = `${permissionScope(request.profileId, request.privateSessionId)}|${request.origin}|${request.permission}`
      let devices = request.mediaDevices
      if (devices) {
        if (!sourceClientId || !clients.has(sourceClientId)) throw new Error('Trusted permission UI required')
        if (allowed) {
          let blocked = await authorizeMedia(devices)
          if (permissions.get(request.id) !== request || request.mediaDevices !== devices) return { allowed: false }
          if (blocked.length) return { allowed: false, blocked }
        }
        for (let device of devices) permissionGrants.set(`${grantKey}:${device}`, allowed)
      } else permissionGrants.set(grantKey, allowed)
      answerPermission(request, allowed)
      publish()
      if (!request.privateSessionId) savePermissionGrants()
      return { allowed }
    }
    if (method === 'downloads') return args.profile ? downloads.filter(item => item.profileId === required(args, 'profile')) : downloads
    if (['download.pause', 'download.resume', 'download.cancel', 'download.reveal'].includes(method)) {
      let record = downloads.find(item => item.id === required(args, 'id'))
      if (!record) throw new Error('Download not found')
      if (required(args, 'profile') !== record.profileId) throw new Error('Download belongs to another profile')
      if (method === 'download.reveal') {
        if (record.state !== 'completed') throw new Error('Download has not completed')
        if (!(await fs.stat(record.path).catch(() => null))?.isFile()) throw new Error('Downloaded file no longer exists')
        shell.showItemInFolder(record.path); return { path: record.path }
      }
      let item = downloadItems.get(record.id)
      if (!item || !record.active) throw new Error('Download is no longer active')
      if (method === 'download.pause') {
        if (record.state !== 'progressing' || item.isPaused()) throw new Error('Download cannot be paused')
        item.pause()
      }
      if (method === 'download.resume') {
        if (!item.canResume() || (!item.isPaused() && record.state !== 'interrupted')) throw new Error('Download cannot be resumed')
        item.resume()
      }
      if (method === 'download.cancel') item.cancel()
      if (downloadItems.has(record.id)) {
        record.paused = item.isPaused(); record.canResume = item.canResume()
      }
      publish(); return { id: record.id, state: record.state }
    }
    if (method === 'settings.agent-idle-unload') {
      if (!configuration) throw new Error('Configuration is not ready')
      if (args.minutes !== undefined) configuration.update(['memory', 'agentIdleUnloadMinutes'], args.minutes)
      return { minutes: args.minutes ?? configuration.memory.agentIdleUnloadMinutes }
    }
    if (method === 'settings.prefix') {
      let key = required(args, 'key').toLowerCase()
      if (!/^[a-z]$/.test(key)) throw new Error('Prefix key must be one letter (used with Control)')
      configuration!.setPrefix(`Ctrl+${key.toUpperCase()}`); return { prefix: `Ctrl+${key.toUpperCase()}` }
    }
    if (method === 'dialog.confirm') {
      let client = resolve(model.clients, args.client, 'Client')
      let response = await requestDialog(client.id, { message: required(args, 'message'), buttons: ['Cancel', 'Continue'], defaultId: 1, cancelId: 0 }).result
      return response === 1
    }
    if (method === 'quit') { setTimeout(() => app.quit(), 100); return { quitting: true } }
    if (method === 'find') {
      let tabId = required(args, 'tab'); tabById(model, tabId)
      let text = String(args.text ?? ''), vim = args.next !== true && args.accept !== true && vimFind?.tabId === tabId ? vimFind : undefined, turn = vim && ++vim.turn
      if (!text) { clearFind(tabId); publish(); return { text } }
      if (args.accept === true) {
        let vim = await startVimAtMatch(tabId, text)
        if (vim !== false) return { text, vim: vim === true }
      }
      let contents = (await ensureLiveTab(tabId)).contents
      if (vim) {
        await pageTools?.frameContexts(tabId, `window.dispatchEvent(new CustomEvent('bmux:vim-aim', { detail: ${JSON.stringify(text)} }))`).catch(() => [])
        if (vim.turn !== turn || contents.isDestroyed()) return { text }
      }
      let current = findResults[tabId], repeat = args.next === true && current?.text === text
      // Electron's findNext option starts a new session when true.
      let requestId = contents.findInPage(text, { findNext: !repeat, forward: args.forward !== false })
      findResults[tabId] = { clientId: sourceClientId, requestId, text, matches: repeat ? current.matches : 0, activeMatchOrdinal: repeat ? current.activeMatchOrdinal : 0, finalUpdate: false }
      publish(); return { text, requestId }
    }
    if (method === 'site-data.clear') {
      let tabId = required(args, 'tab'); tabById(model, tabId)
      let live = await ensureLiveTab(tabId), contents = live.contents
      let url = new URL(contents.getURL())
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Open a website to clear its data')
      if (url.origin !== required(args, 'origin')) throw new Error('The page changed. Reopen Site information and try again')
      let saved = { entries: contents.navigationHistory.getAllEntries(), index: contents.navigationHistory.getActiveIndex() }
      let unload = async () => {
        // Stop the old document from restoring cookies or storage while clearing.
        live.initialNavigation = undefined
        contents.stop()
        await loadPage(contents, 'about:blank')
        return true
      }
      await (live.unloadGuard?.run(unload, false) ?? unload())
      // did-navigate releases the unload guard, including on successful loads.
      if (contents.isDestroyed() || contents.getURL() !== 'about:blank') throw new Error('Site data clearing was cancelled')
      let document = documents.get(tabId)
      await contents.session.clearData({ origins: [url.origin], dataTypes: ['cookies', 'localStorage', 'indexedDB', 'fileSystems', 'serviceWorkers', 'cache', 'backgroundFetch', 'webSQL'] })
      await contents.session.cookies.flushStore()
      if (tabs.get(tabId) !== live || contents.isDestroyed() || documents.get(tabId) !== document || contents.getURL() !== 'about:blank') throw new Error('The page changed while clearing site data')
      // History restoration requires fresh WebContents. Reuse the lazy-page
      // restoration path to preserve Back/Forward without reviving the old page.
      disposeTab(tabId)
      tabById(model, tabId).tab.url = url.href
      idleHistory.set(tabId, saved)
      let reloaded = await ensureLiveTab(tabId)
      changed(); await visualQueue
      return { origin: url.origin, url: reloaded.contents.getURL() }
    }
    if (method === 'reload' || method === 'hard-reload') {
      let tabId = required(args, 'tab'), { tab } = tabById(model, tabId)
      let reconnect = crashes[tabId]?.includes('ERR_HTTP2_PROTOCOL_ERROR') === true
      clearNavigationError(tabId); loading[tabId] = true; publish()
      try {
        // A reload must be able to interrupt an unfinished initial navigation.
        let live = await ensureLiveTab(tabId, false), contents = live.contents
        live.initialNavigation = undefined
        contents.stop()
        if (reconnect) {
          // Another streaming page can keep a rejected HTTP/2 connection in the pool.
          let document = documents.get(tabId), navigation = live.pendingNavigation
          await contents.session.closeAllConnections()
          if (tabs.get(tabId) !== live || !isLiveTabOpen(live) || documents.get(tabId) !== document || live.pendingNavigation !== navigation) return { pane: tabId }
        }
        loading[tabId] = true; publish()
        if (!contents.getURL() || contents.getURL() === 'about:blank' && tab.url !== 'about:blank') void guardedLoad(live, tab.url).catch(reportError)
        else if (method === 'hard-reload') guardedNavigation(live, () => contents.reloadIgnoringCache())
        else guardedNavigation(live, () => contents.reload())
      } catch (error) { delete loading[tabId]; publish(); throw error }
      return { pane: tabId }
    }
    if (method === 'stop') {
      let tabId = required(args, 'tab')
      plugins?.stopBrowsing(tabId)
      let live = await ensureLiveTab(tabId, false)
      live.initialNavigation = undefined
      live.unloadGuard?.cancel()
      live.contents.stop()
      clearNavigationError(tabId); delete loading[tabId]
      publish(); return { pane: tabId }
    }
    if (['back', 'forward'].includes(method)) {
      let tabId = required(args, 'tab'); tabById(model, tabId)
      let live = await ensureLiveTab(tabId), contents = live.contents
      if (args.newWindow === true) {
        let history = contents.navigationHistory
        let entry = history.getEntryAtIndex(history.getActiveIndex() + (method === 'back' ? -1 : 1))
        if (!entry || entry.url === 'about:blank') return { pane: tabId }
        let { pane, session } = tabById(model, tabId)
        return execute({ method: 'new-window', args: { session: session.id, profile: pane.profileId, url: entry.url } }, sourceClientId)
      }
      clearNavigationError(tabId)
      if (method === 'back') {
        if (contents.navigationHistory.canGoBack()) guardedNavigation(live, () => contents.navigationHistory.goBack())
        else {
          let { pane, window } = paneById(model, tabId)
          let opener = backOpener(model, pane)
          if (opener) {
            let affected = model.clients.filter(client => client.windowId === window.id && client.paneId === pane.id).map(client => client.id)
            let result = await execute({ method: 'kill-pane', args: { pane: pane.id } }) as { cancelled?: string }
            if (result.cancelled) return result
            if (!walkPanes(model).some(item => item.pane === opener.pane)) return { closed: tabId }
            for (let clientId of affected) {
              let client = model.clients.find(client => client.id === clientId)
              if (client) { client.sessionId = opener.session.id; client.windowId = opener.window.id; client.paneId = opener.pane.id }
            }
            changed(); await visualQueue
            if (focusedClientId && affected.includes(focusedClientId)) await execute({ method: 'focus-page', args: { client: focusedClientId } })
            return { closed: tabId, pane: opener.pane.id }
          }
        }
      }
      if (method === 'forward' && contents.navigationHistory.canGoForward()) guardedNavigation(live, () => contents.navigationHistory.goForward())
      publish(); return { pane: tabId }
    }
    if (method === 'history.go-to') {
      let tabId = required(args, 'tab'); tabById(model, tabId)
      let live = await ensureLiveTab(tabId), contents = live.contents
      let index = args.index
      let history = contents.navigationHistory
      if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= history.length()) throw new Error('Invalid history entry')
      guardedNavigation(live, () => history.goToIndex(index))
      publish(); return { pane: tabId, index }
    }
    if (method === 'history.remove') {
      let profile = resolve(model.profiles, required(args, 'profile'), 'Profile')
      let url = required(args, 'url')
      let previous = profile.history ?? []
      profile.history = previous.filter(entry => entry.url !== url)
      if (profile.history.length !== previous.length) save()
      return { removed: profile.history.length !== previous.length }
    }
    if (method === 'navigate' && args.waitUntil === 'none') {
      let tabId = required(args, 'tab')
      let { tab, session } = tabById(model, tabId)
      let url = normalizeUrl(required(args, 'url'), searchAppForSession(session))
      let live = tabs.get(tabId) ?? createLiveTab(tabId, false)
      let navigation = Symbol()
      live.pendingNavigation = navigation
      live.pendingUrl = url
      clearNavigationError(tabId); security[tabId] = initialSecurity(url, true); loading[tabId] = true
      save(); void scheduleVisuals(); remotePageNavigated(tabId)
      // did-navigate owns the committed URL; do not overwrite it with a pending request.
      // did-fail-load reports failures, including failures before a navigation commits.
      let actor = isAutomationCommand(sourceClientId) ? trackAutomatedNavigation(tabId) : undefined
      void live.ready.then(async () => { checkControl(method, args); if (isLiveTabOpen(live) && live.pendingNavigation === navigation) { await interruptHistoryRestore(live); if (isLiveTabOpen(live) && live.pendingNavigation === navigation) return guardedLoad(live, url).then(() => { navigationCrashMarker.clear(tabId, url) }) } }).catch(error => { if (!live.disposed && live.pendingNavigation === navigation && !navigationAborted(error)) { setNavigationError(tabId, errorText(error), url); publish() } }).finally(() => {
        if (live.pendingNavigation !== navigation) return
        live.pendingNavigation = undefined
        if (live.disposed || live.contents.isDestroyed() || !live.contents.isLoading()) { delete loading[tabId]; if (live.pendingUrl === url) live.pendingUrl = undefined }
        publish(); remotePageNavigated(tabId)
        if (!live.disposed) void scheduleVisuals()
      })
      return { id: tabId, url, loading: true }
    }
    if (!['navigate', 'eval', 'dom', 'screenshot', 'click', 'type', 'key', 'wait', 'cdp', 'back', 'forward', 'reload', 'find', 'zoom', 'devtools'].includes(method)) throw new Error(`Unknown command: ${method}`)
    let tabId = required(args, 'tab')
    tabById(model, tabId)
    await visualQueue
    return serializeTab(tabId, async () => {
      checkControl(method, args)
      let { tab, pane, session } = tabById(model, tabId)
      if (isAutomationCommand(sourceClientId) && !controlObservation.has(method)) attention.assert(pane.id)
      let destination = automationTargetUrl(method, args)
      if (isAutomationCommand(sourceClientId) && automatedMethods.has(method)) automationSafety?.assertAvailable(pane.profileId, tabId, destination ? normalizeUrl(destination, searchAppForSession(session)) : tab.url, { paneId: pane.id, ...agentInfo(pane) })
      if (typeof args._pluginGuard === 'function') args._pluginGuard()
      let live = method === 'navigate' ? await ensureLiveTab(tabId, false) : await ensureLiveTab(tabId)
      checkControl(method, args)
      let contents = live.contents
      let background = resolve(model.profiles, pane.profileId, 'Profile').background
      let wakePage = method !== 'screenshot' || args.fullPage !== false
      if (wakePage) contents.setBackgroundThrottling(false)
      let syntheticInput = ['click', 'type', 'key'].includes(method) || (method === 'cdp' && String(args.method).startsWith('Input.'))
      if (syntheticInput) { automatedContents.add(contents.id); contents.setIgnoreMenuShortcuts(true) }
      try {
        // The renderer owns swipe recognition, so disable it before dispatching
        // automation input rather than waiting for a native mouse notification.
        if (syntheticInput) await live.refreshSwipe?.()
        if (method === 'navigate') {
          let failures = proxyRelays.get(paneConnectionId(pane))?.failures ?? 0
          let responseCode = 0
          let response = (_event: Electron.Event, _url: string, code: number) => { responseCode = code }
          contents.on('did-navigate', response)
          let actor = isAutomationCommand(sourceClientId) ? trackAutomatedNavigation(tabId) : undefined
          try { await guardedLoad(live, normalizeUrl(required(args, 'url'), searchAppForSession(session))) }
          catch (error) { if (hostProxy && /PROXY|TUNNEL|SOCKS/.test(errorText(error))) throw new Error('PROXY_UNAVAILABLE'); throw error }
          finally { contents.off('did-navigate', response); if (actor && automatedNavigations.get(tabId) === actor) automatedNavigations.delete(tabId) }
          if (hostProxy && (responseCode === 504 || responseCode >= 590 || (proxyRelays.get(paneConnectionId(pane))?.failures ?? 0) > failures)) throw new Error('PROXY_UNAVAILABLE')
          return { id: tab.id, url: contents.getURL() }
        }
        if (method === 'reload') { clearNavigationError(tabId); guardedNavigation(live, () => contents.reload()); publish(); return { reloading: tabId } }
        if (method === 'back' || method === 'forward') { let history = contents.navigationHistory; if (method === 'back' && history.canGoBack()) guardedNavigation(live, () => history.goBack()); if (method === 'forward' && history.canGoForward()) guardedNavigation(live, () => history.goForward()); return { pane: tabId } }
        if (method === 'devtools') { contents.openDevTools({ mode: 'detach', activate: false }); return { opened: tabId } }
        if (method === 'zoom') { tab.zoom = Math.max(0.25, Math.min(3, Number(args.factor) || 1)); contents.setZoomFactor(lockedViewport(tabId) ? 1 : tab.zoom); save(); void scheduleVisuals(); return { factor: tab.zoom } }
        if (method === 'eval') {
          let result = await cdp(tabId, 'Runtime.evaluate', { expression: required(args, 'expression'), awaitPromise: true, returnByValue: true, timeout: 15000 })
          if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
          return result.result.value ?? null
        }
        if (method === 'dom') {
          let selector = args.selector === undefined ? undefined : required(args, 'selector')
          let limit = args.limit === undefined ? undefined : Number(args.limit)
          if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) throw new Error('DOM limit must be a positive integer')
          let element = selector ? `document.querySelector(${JSON.stringify(selector)})` : args.html === true ? 'document.documentElement' : 'document.body'
          // Bound the text in the page before transferring it over CDP. Count Unicode code points.
          let expression = `(() => {
            let element = ${element}
            if (!element && ${!!selector}) return null
            let content = ${args.html === true ? 'element?.outerHTML' : 'element?.innerText ?? element?.textContent'} ?? ""
            let limit = ${limit ?? 'undefined'}
            if (limit === undefined) return { content }
            let end = 0, count = 0
            for (let character of content) {
              if (count++ === limit) break
              end += character.length
            }
            return { content: content.slice(0, end), truncated: end < content.length }
          })()`
          let result = await cdp(tabId, 'Runtime.evaluate', { expression, returnByValue: true }, undefined, true)
          if (result.exceptionDetails) throw new Error(selector ? 'Invalid DOM selector' : 'Unable to read DOM')
          if (result.result.value === null) throw new Error('DOM selector not found')
          return { pane: tabId, url: contents.getURL(), ...result.result.value, ...(selector ? { selector } : {}) }
        }
        if (method === 'cdp') return await cdp(tabId, required(args, 'method'), (args.params ?? {}) as Record<string, unknown>, typeof args.sessionId === 'string' ? args.sessionId : undefined, false, true, args.scrolling)
        if (method === 'screenshot') {
          assertFrameCapture(contents)
          if (args.encoding !== undefined && args.encoding !== 'base64') throw new Error('Screenshot encoding must be base64')
          let target = args.encoding === 'base64' ? undefined : path.resolve(required(args, 'output'))
          let image: Buffer
          if (args.fullPage === false) {
            let result = await captureViewportScreenshot(contents, args)
            if (!target) return { pane: tabId, data: result.data.toString('base64'), format: result.format, fullPage: false }
            image = result.data
          } else {
            if (args.encoding !== undefined || args.format !== undefined || args.quality !== undefined || args.maxDimension !== undefined) throw new Error('Image encoding options require viewport capture')
            let metrics = await cdp(tabId, 'Page.getLayoutMetrics')
            let size = metrics.cssContentSize ?? metrics.contentSize
            if (size.width * size.height > 80_000_000) throw new Error('Page exceeds 80 megapixels; use --viewport or a CDP clip')
            let result = await cdp(tabId, 'Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: true, clip: { x: 0, y: 0, width: Math.max(1, size.width), height: Math.max(1, size.height), scale: 1 } })
            image = Buffer.from(result.data, 'base64')
          }
          await fs.mkdir(path.dirname(target!), { recursive: true })
          await fs.writeFile(target!, image, { mode: 0o600 })
          return { pane: tabId, path: target, fullPage: args.fullPage !== false }
        }
        if (method === 'wait') {
          let { timeout, ms, expression } = waitOptions(args)
          let started = Date.now()
          if (ms !== undefined) { await sleep(ms); return { waited: Date.now() - started } }
          while (Date.now() - started < timeout) {
            let result
            try { result = await cdp(tabId, 'Runtime.evaluate', { expression, returnByValue: true }) }
            catch (error) {
              if (!/Inspected target navigated or closed|Execution context was destroyed/.test(errorText(error))) throw error
              await sleep(100)
              continue
            }
            if (result.exceptionDetails) throw new Error(args.selector !== undefined ? 'Invalid wait selector' : 'Wait expression threw an error')
            if (result.result.value) return { matched: true }
            await sleep(100)
          }
          throw new Error(`Wait timed out after ${timeout}ms`)
        }
        if (method === 'click' || method === 'type') {
          if (args.selector) {
            let result = await cdp(tabId, 'Runtime.evaluate', { expression: `(() => { let e = document.querySelector(${JSON.stringify(args.selector)}); if (!e) throw new Error('Selector not found'); e.scrollIntoView({block:'center'}); e.focus(); let r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`, returnByValue: true })
            if (result.exceptionDetails) throw new Error('Selector not found or not interactable')
            if (method === 'click') { let point = result.result.value; await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 }, undefined, false, true); await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 }, undefined, false, true) }
          } else if (method === 'click') {
            if (!Number.isFinite(Number(args.x)) || !Number.isFinite(Number(args.y))) throw new Error('Provide selector or x and y')
            for (let type of ['mousePressed', 'mouseReleased']) await cdp(tabId, 'Input.dispatchMouseEvent', { type, x: Number(args.x), y: Number(args.y), button: 'left', clickCount: 1 }, undefined, false, true)
          }
          if (method === 'type') await cdp(tabId, 'Input.insertText', { text: String(args.text ?? '') })
          return { pane: tabId }
        }
        if (method === 'key') {
          let parts = required(args, 'key').split('+')
          let key = parts.pop()!
          let modifierFlags: Record<string, number> = { Alt: 1, Control: 2, Ctrl: 2, Meta: 4, Command: 4, Cmd: 4, Shift: 8 }
          let modifiers = parts.reduce((value, part) => { if (!modifierFlags[part]) throw new Error(`Unknown modifier ${part}`); return value | modifierFlags[part] }, 0)
          let codes: Record<string, number> = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8, PageUp: 33, PageDown: 34, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Delete: 46 }
          // CDP bypasses AppKit's key binding translation on macOS.
          let editing: Record<string, string> = { a: 'selectAll', c: 'copy', x: 'cut', v: 'paste', z: 'undo' }
          let command = modifiers === 4 ? editing[key.toLowerCase()] : modifiers === 12 && key.toLowerCase() === 'z' ? 'redo' : undefined
          let code = /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key
          for (let type of ['keyDown', 'keyUp']) await cdp(tabId, 'Input.dispatchKeyEvent', { type, key, code, modifiers, windowsVirtualKeyCode: codes[key] ?? key.toUpperCase().charCodeAt(0), ...(type === 'keyDown' && command ? { commands: [command] } : {}), ...(type === 'keyDown' && key === 'Enter' && !modifiers ? { text: '\r' } : {}) })
          return { pane: tabId }
        }
      } finally {
        lastTabUse.set(tabId, Date.now())
        if (syntheticInput) automatedContents.delete(contents.id)
        if (!contents.isDestroyed()) {
          if (syntheticInput) { contents.setIgnoreMenuShortcuts(false); await live.refreshSwipe?.() }
          if (wakePage) contents.setBackgroundThrottling(!background)
        }
      }
      return null
    })
  }
  let start = async (background: boolean) => {
    await settingsReady
    await previewCache.restore(previewOwners())
    await fs.rm(privateStorageRoot, { recursive: true, force: true })
    configuration = createConfig(configPath(dataDirectory), refreshSettings, legacyPrefix)
    for (let { session, pane } of walkPanes(model)) {
      // Inactive restored panes need their icons before they have WebContents.
      let cachedIcon = faviconCache.get(pane.profileId, pane.url, session.private ? session.id : undefined)
      if (cachedIcon) favicons[pane.id] = cachedIcon
      if (shouldDeferStartupPane({ lazyRestore: configuration.memory.lazyRestore, headless: background && process.env.BMUX_AUTOSTART !== '1', backgroundProfile: resolve(model.profiles, pane.profileId, 'Profile').background, keepAlive: pane.keepAlive, deferBackground: process.env.BMUX_LAZY_RESTORE_BACKGROUND === '1' })) deferredTabs.add(pane.id)
    }
    // EasyList closes each connection. Node's fetch can throw outside its promise
    // when that happens mid-read, which opens Electron's blocking error alert.
    filters = createRequestFilters({ fetch: (url, options) => net.fetch(url, { ...options, credentials: 'omit', bypassCustomProtocolHandlers: true }), blocked: session => accountNetworkBlocks.has(session), resources: path.join(app.getAppPath(), 'resources'), directory: path.join(dataDirectory, 'filters'), settings: browserSettings, changed: publish, context: contentsId => {
      let entry = [...tabs].find(([, live]) => live.contents.id === contentsId)
      if (!entry || entry[1].contents.isDestroyed()) return undefined
      let url = entry[1].pendingUrl ?? entry[1].contents.getURL()
      return { tabId: entry[0], adblock: tabById(model, entry[0]).pane.adblock, url: pageOrigin(url) ? url : tabById(model, entry[0]).tab.url }
    } })
    pageTools = createPageTools({ clipboard: textClipboard, openLink: tabId => activateClickMode(focusedClientId, tabId), openFind, hover: hoverPage, mediaControl: promptMediaControl, securityKey: securityKeyPrompts.attach, keyboard: () => configuration!.keyboard, vimEditing: () => configuration!.vimEditing, pageMotions: () => configuration!.labs.pageMotions, adblock: contentsId => {
      let entry = [...tabs].find(([, live]) => !live.contents.isDestroyed() && live.contents.id === contentsId)
      return entry ? tabById(model, entry[0]).pane.adblock : undefined
    }, visible: contentsId => [...tabs.values()].some(live => !live.contents.isDestroyed() && live.contents.id === contentsId && !live.parent.isDestroyed() && live.parent.isVisible()), directory: path.dirname(configuration.path), settings: browserSettings, changed: publish, styles: (url, ids, classes) => filters!.styles(url, ids, classes) })
    savedForms = createSavedForms({ directory: path.join(dataDirectory, 'saved-forms'), available: () => safeStorage.isEncryptionAvailable(), encrypt: text => safeStorage.encryptString(text), decrypt: data => safeStorage.decryptString(data), browser: createPluginBrowser({ context: pluginContext, cdp: (tab, method, params) => cdp(tab, method, params), execute }) })
    automation = createAutomationPolicy({ file: path.join(dataDirectory, 'automation-ledger.json'), settings: () => configuration!.automation })
    automationSafety = createAutomationSafety({ file: path.join(dataDirectory, 'automation-safety.json'), settings: () => configuration!.automation.safety, changed: publish, sessionManaged: (profileId, paneId) => plugins?.sessionManaged(profileId, paneId) ?? false })
    plugins = createPlugins({ socialCapture: {
      select: async (context, plugin, names, query) => {
        if (!context.paneId || !context.profileId || !socialHooks || remotePages.has(context.paneId) || tabById(model, context.paneId).session.private) throw new Error('Social capture requires a local non-private tab')
        await socialHooks.select(plugin, paneConnectionId(tabById(model, context.paneId).pane), names, query.trim())
      },
      enqueue: async (context, plugin, names, capture, posts) => {
        if (!context.paneId || !context.profileId || !socialHooks || tabById(model, context.paneId).session.private) throw new Error('Social capture is unavailable')
        let profile = paneConnectionId(tabById(model, context.paneId).pane)
        for (let name of names) await socialHooks.enqueue(plugin, profile, posts, name, capture)
      },
    }, browseHistory: async (context, method, args) => {
      let local = !!context.paneId && !remotePages.has(context.paneId)
      let enabled = local && !tabById(model, context.paneId!).session.private && configuration!.browseRecording.enabled
      if (method === 'history.status') return { local, enabled }
      if (!enabled) return { status: 'disabled' }
      return browseRecorder.store(args.state, args.image, { profileId: context.profileId, session: context.sessionId, runId: context.runId, mode: 'automation', platform: args.platform })
    }, finished: runId => websiteLocks.release(runId), overlayChanged: publishOverlay, decisions: account ? (method, args) => method === 'usage' ? account('/api/ai/usage') : account(method === 'memory' ? '/api/ai/memory' : '/api/ai/decisions', args) : undefined, activity: context => context.paneId ? trackActivity(context.paneId, context.agentId ?? 'plugin', 'plugin.run', context) : undefined, bundledDirectory: path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'bundled-plugins'), directory: path.join(path.dirname(configuration.path), 'plugins'), cli: path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'bin/bmux.mjs'), dataDirectory, settings: () => configuration!.plugins, changed: () => { publish(); void bookmarkPluginPages?.refreshAll() }, context: pluginContext, interactive: pluginInteractive, selected: pluginSelected, prepare: async (context, title, signal, destination) => {
      signal.throwIfAborted()
      if (!pluginSelected(context) || !context.profileId || !context.sessionId || !context.clientId) throw new Error('Selected profile unavailable')
      let paneId = context.paneId
      if (destination !== 'current') {
        let window = await execute({ method: 'new-window', args: { session: context.sessionId, client: context.clientId, profile: context.profileId, name: title, agentId: context.agentId, _skipInitialAddress: true } }, context.clientId) as InternalWindow
        paneId = window.panes[0].id
      }
      if (!paneId) throw new Error('Selected pane unavailable')
      let live = await ensureLiveTab(paneId)
      live.muted = true
      live.contents.setAudioMuted(true)
      audio[paneId] = { playing: false, muted: true }
      publish()
      return pluginContext({ ...agentInfo(context), clientId: context.clientId, paneId })
    }, show: clientId => { let chrome = clients.get(clientId)?.chrome.webContents; chrome?.focus(); chrome?.send('focus-control', 'plugin-dialog') }, browser: createPluginBrowser({ scope: (context, method, args, signal, operation) => accountJobScope(context, method, () => pluginCommand.run({ ...context, signal }, () => {
      if (context.pacing !== 'plugin' || !context.paneId || !context.profileId || !['dom', 'eval', 'wait', 'fill', 'type', 'click', 'cdp', 'navigate', 'back', 'forward', 'reload', 'key', 'scroll', 'screenshot', 'forms.list', 'forms.save', 'forms.fill', 'forms.delete'].includes(method)) return operation()
      if (!agentAction(method, args) && (readsPage(method, args) || method === 'screenshot') && context.runId && websiteLocks.owns(context.profileId, context.url ?? '', context.runId)) return operation()
      return runAgentAction(context.paneId, method, args, async () => {
        signal.throwIfAborted()
        let target = automationTargetUrl(method, args)
        websiteLocks.claim(context.profileId!, [context.url ?? '', ...(target ? [target] : [])], context.runId!)
        return operation()
      }, context.runId)
    })), activity: (context, method) => context.paneId && !['navigate','back','forward','reload','key','scroll','screenshot'].includes(method) ? trackActivity(context.paneId, context.agentId ?? 'plugin', method, context) : undefined, context: pluginContext, read: readAutomationPage, action: runAgentAction, cdp: (tab, method, params, scrolling) => cdp(tab, method, params, undefined, false, true, scrolling), execute: command => pluginActor.run(true, () => execute(command)), before: async (context, method, args) => {
      await guardAutomation(context, automationTargetUrl(method, args), paceAutomationCommand(method, args), ['navigate', 'reload', 'hard-reload'].includes(method))
      if (context.paneId) tabs.get(context.paneId)?.inputLock?.showCommand(agentCommandLabel(method, args))
    } }), automation: { ...automation, acquire: args => { let lease = automation!.acquire(args); tabAutomation.set(args.tabId, lease.token); return lease }, release: token => { for (let [tabId, active] of tabAutomation) if (active === token) tabAutomation.delete(tabId); return automation!.release(token) } } })
    bookmarkPluginPages = createBookmarkPluginPages({ definitions: () => plugins?.bookmarks() ?? [], attachments: tabId => {
      let source = tabById(model, tabId).pane.bookmarkSource
      return source ? bookmarkPlugins[source.profileId]?.[source.bookmarkId] ?? [] : []
    }, cdp: (tabId, method, args) => cdp(tabId, method, args, undefined, true), changed: publish, update: async (tabId, attachment) => {
      let source = tabById(model, tabId).pane.bookmarkSource
      if (!source) throw new Error('Bookmark attachment unavailable')
      return execute({ method: 'bookmark.plugins.update', args: { id: attachment.id, enabled: attachment.enabled, values: attachment.values, profile: source.profileId, bookmark: source.bookmarkId } })
    } })
    socialHooks = createSocialHooks({ directory: dataDirectory, ...credentialEncryption, changed: publish, enabled: id => plugins?.list().some(plugin => plugin.id === id && plugin.enabled) ?? false, targets: () => [...tabs].filter(([,live]) => !live.disposed && !live.contents.isDestroyed()).map(([id,live]) => { let target = tabById(model,id); return { contents:live.contents, profile:paneConnectionId(target.pane), private:target.session.private === true } }) })
    await socialHooks.ready
    let migratingSocial = false, socialMigrationRetry = new Map<string,number>()
    socialHookTimer = setInterval(() => {
      if (migratingSocial) return
      migratingSocial = true
      void (async () => {
        let profiles = [...new Set([...tabs.keys()].map(id => paneConnectionId(tabById(model,id).pane)))].sort((a,b) => (a === 'profile_default' ? -1 : b === 'profile_default' ? 1 : a.localeCompare(b)))
        for (let profile of profiles) {
          if ((socialMigrationRetry.get(profile) ?? 0) > Date.now()) continue
          await extensions.migrateTweetTrace(profile, async settings => { await socialHooks!.migrate(profile,settings); if (!configuration!.plugins['bmux.x']?.enabled) configuration!.update(['plugins','bmux.x','enabled'],true) }).catch(() => { socialMigrationRetry.set(profile,Date.now()+60000) })
        }
        await socialHooks?.tick()
      })().catch(reportError).finally(() => { migratingSocial = false })
    }, 2000)
    await plugins.ready
    refreshSettings()
    await scheduleVisuals()
    let recordMemory = () => { try { memory.record() } catch (error) { reportError(error) } }
    recordMemory()
    memoryTimer = setInterval(recordMemory, MEMORY_INTERVAL_MS)
    let captureBusy = false, captureCursor = 0
    let captureManualBrowse = async () => {
      if (captureBusy || !configuration?.browseRecording.enabled || !configuration.browseRecording.manual) return
      let candidates = [...tabs].filter(([id, live]) => !remotePages.has(id) && !plugins?.browsingPane(id) && !live.disposed && live.view.getVisible() && live.parent.isVisible() && !tabById(model, id).session.private)
      let entry = candidates[captureCursor++ % candidates.length]
      if (!entry) return
      captureBusy = true
      try {
        let [id, live] = entry, { pane, session } = tabById(model, id)
        await browseRecorder.capture(live.contents, path.join(path.dirname(configuration.path), 'plugins'), { profileId: pane.profileId, session: session.id, mode: 'manual' }, () => configuration!.browseRecording.enabled && configuration!.browseRecording.manual && !live.disposed && live.view.getVisible() && !plugins?.browsingPane(id))
      } finally { captureBusy = false }
    }
    previewTimer = setInterval(() => {
      void captureManualBrowse()
      if (remotePreviewsEnabled) return
      let oldestFirst = [...tabs].sort(([a], [b]) => (snapshots[a]?.capturedAt ?? 0) - (snapshots[b]?.capturedAt ?? 0))
      for (let [paneId, live] of oldestFirst) if (!snapshots[paneId] || live.parent.isVisible() && Date.now() - snapshots[paneId].capturedAt >= 15000) requestPreview(paneId, live)
    }, 5000)
    previewTimer.unref()
    memoryTimer.unref()
    let idleTimer = setInterval(() => { void checkIdleTabs() }, MEMORY_INTERVAL_MS)
    idleTimer.unref()
    idleUnloadTimer = idleTimer
    if (background) { model.clients = []; save(); return }
    let restore = [...model.clients]
    if (!restore.length) { await createClient(model.sessions[0].id); return }
    let selectedClient = restore.find(client => client.id === model.lastFocusedClientId) ?? restore[restore.length - 1]
    repairClients()
    for (let client of restore) await createClient(client.sessionId, client, false)
    let selected = clients.get(selectedClient.id)!
    await app.dock?.show(); selected.window.show(); await focusWindow(selected.window)
  }
  let shutdown = () => {
    clearInterval(activityTimer); activity.close()
    if (shuttingDown) return previewCache.flush()
    shuttingDown = true
    for (let workspace of remoteWorkspaces.values()) workspace.metadata.webContents.close({ waitForBeforeUnload: false })
    remoteWorkspaces.clear()
    for (let cancel of agentUnlockTimers.values()) cancel()
    agentUnlockTimers.clear()
    agentInputOverrides.clear()
    proxyRecovery.close()
    proxyNavigationRecovery.close()
    clearInterval(memoryTimer)
    clearInterval(idleUnloadTimer)
    clearTimeout(pageLimitTimer)
    clearInterval(previewTimer)
    previewRefresh.close()
    app.off('login', proxyLogin)
    accountProxies.close()
    void proxyRelays.closeAll()
    clickMode.cancel()
    crashRecovery.close()
    extensions.close()
    for (let window of extensionWindows) if (!window.isDestroyed()) window.destroy()
    if (socialHookTimer) clearInterval(socialHookTimer)
    bookmarkPluginPages?.close()
    pageTools?.close()
    filters?.close()
    void accountJobs.close().catch(() => undefined)
    plugins?.close()
    automation?.close()
    configuration?.close()
    agentStatePublisher.cancel()
    clearTimeout(persistTimer); clearTimeout(publishTimer); clearTimeout(overlayPublishTimer)
    faviconCache.close()
    writeModel(dataDirectory, model, bookmarkFile)
    for (let tabId of tabs.keys()) disposeTab(tabId)
    for (let host of hosts.values()) if (!host.isDestroyed()) host.destroy()
    return previewCache.flush()
  }
  let testProxyConfiguration = async (proxy: NonNullable<FingerprintProfile['proxy']>, credentials?: ProxyCredentials) => {
    let probe = id('profile')
    try { let relay = await proxyRelays.create(probe,proxy,credentials); return await testProxyRelay(relay,process.env.BMUX_PROXY_TEST_URL ?? 'https://ipwho.is/') }
    finally { await proxyRelays.close(probe) }
  }
  let management = createRemoteManagement({
    model, interactiveOnly, hostProxy, initializeFingerprint,
    credentials:{ ...proxyCredentials, available:credentialEncryption.available },
    assertControl:controls.assert,
    saveProxy:saveDefaultConnection,
    testProxy:testProxyConfiguration,
    persist:() => {
      clearTimeout(persistTimer); writeModel(dataDirectory,model,bookmarkFile)
      if (process.platform !== 'win32') { let descriptor = fsSync.openSync(dataDirectory,'r'); try { fsSync.fsyncSync(descriptor) } finally { fsSync.closeSync(descriptor) } }
    },
    changed,
    reopen:async pane => { disposeTab(pane); await scheduleVisuals() },
  })
  let remoteNavigation = () => Object.fromEntries([...new Set([...Object.keys(loading), ...Object.keys(crashes)])].map(pane => {
    let error = crashes[pane], url = error ? failedUrls[pane] : tabs.get(pane)?.pendingUrl
    return [pane, { ...(loading[pane] ? { loading: true } : {}), ...(url ? { url } : {}), ...(error ? { error } : {}) }]
  }))
  let remoteSessionState = (session: WorkspaceSession) => ({ ...session, windows:session.windows.map(window => ({
    ...window,
    panes:window.panes.map(({ fingerprint: _fingerprint,...pane }) => pane),
  })) })
  let remote = {
    onNavigate: (listener: (loadingPane?: string) => void) => { remoteNavigationListeners.add(listener); return () => { remoteNavigationListeners.delete(listener) } },
    accountConfiguration: (platform: string, profileId: string, operation?: Parameters<NonNullable<typeof plugins>['accountConfiguration']>[2]) => {
      if (!model.profiles.some(profile => profile.id === profileId) || !plugins) throw new Error('Browsing profile unavailable')
      return plugins.accountConfiguration(platform, profileId, operation)
    },
    capabilities:management.capabilities,
    fingerprints,
    inspectFingerprint: (pane: string) => {
      let target = paneById(model,pane)
      let current = captureFingerprint(target,'Current settings','fingerprint_current')
      let locked = profileFingerprint(resolve(model.profiles,target.pane.profileId,'Profile'))
      let applied = target.pane.fingerprint
      return { current, ...(applied && applied.scope === fingerprints.scope() && applied.settings === fingerprintSettings(current) ? { applied } : {}), ...(locked && locked.scope === fingerprints.scope() ? { locked:locked.value } : {}), needsLock: !!locked && fingerprintSettings(locked.value) !== fingerprintSettings(current), proxyCredentialsAvailable:!hostProxy && credentialEncryption.available() }
    },
    applyFingerprint: async (pane: string, key: string, settings: string, owner: string, generation: number, replacement?: ProxyCredentials) => {
      let scope = fingerprints.scope()
      let record = () => model.fingerprintSync?.scopes[scope]?.records[key]
      let value = record()?.value, target = paneById(model,pane)
      if (!value || fingerprintSettings(value) !== settings) throw new Error('STALE_FINGERPRINT')
      let lock = { scope,value }
      if (replacement) {
        prepareFingerprintApply(target,lock,owner,generation,replacement)
        try { await testProxyConfiguration(value.proxy!,replacement) }
        catch { throw new Error('FINGERPRINT_PROXY_TEST_FAILED') }
        if (fingerprints.scope() !== scope || !record()?.value || fingerprintSettings(record()!.value!) !== settings) throw new Error('STALE_FINGERPRINT')
      }
      return applyFingerprint(target,lock,owner,generation,undefined,replacement)
    },
    rpc:management.rpc,
    sessionRevision:management.sessionRevision,
    attentions: () => {
      let sessionsByPane = new Map(walkPanes(model).map(({ pane, session }) => [pane.id, session.id]))
      attention.sync(sessionsByPane, automationSafety?.status().profiles ?? [])
      return attention.active().map(({ originator: _originator, attempts, ...item }) => ({ ...item, ...(attempts.length ? { attempt: attempts.at(-1) } : {}) }))
    },
    attentionHistory: () => attention.all().map(({ originator: _originator, attempts, ...item }) => ({ ...item, ...(attempts.length ? { attempt: attempts.at(-1) } : {}) })),
    resume: async (owner: string, generation: number, pane: string, episode?: string, request?: string, revision?: number) => {
      let target = paneById(model,pane)
      controls.assert(target.session.id,owner,generation)
      if (episode && request) { let duplicate = attention.receipt(pane,episode,request); if (duplicate) return duplicate }
      let current = remote.attentions().find(item => item.pane === pane && (!episode || item.episode === episode))
      if (episode && !current || current && request && (current.revision !== revision || current.status !== 'pending')) throw new Error('ATTENTION_CHANGED')
      if (current && requiresTaskVerification(attention.active().find(item => item.episode === current.episode)) && (!request || !Number.isInteger(revision))) throw new Error('VERIFIED_RESUME_REQUIRED')
      let page = await inspectAutomationPage(pane)
      if (!/^https?:\/\//.test(page.url)) throw new Error('Open the affected website before resuming automation')
      controls.assert(target.session.id,owner,generation)
      if (paneById(model,pane).pane !== target.pane || current && !remote.attentions().some(item => item.pane === pane && item.episode === current.episode && item.revision === current.revision && item.status === 'pending')) throw new Error('ATTENTION_CHANGED')
      automationSafety?.resume(target.pane.profileId,page)
      if (current && request && Number.isInteger(revision)) {
        let result = attention.acknowledge(pane,current.episode,revision!,request)
        publish(); return result
      }
      attention.resolve(pane,episode); publish(); return { resumed:true }
    },
    enablePreviews: () => { remotePreviewsEnabled = true; for (let pane of tabs.keys()) previewRefresh.request(pane) },
    previews: async (sessionId: string) => {
      let session = model.sessions.find(session => session.id === sessionId && !session.ephemeral)
      if (!session) throw new Error('Remote session unavailable')
      let paneIds = session.windows.flatMap(window => window.panes.map(pane => pane.id))
      // Fetching a preview only reads the cache; agent actions schedule captures.
      return Object.fromEntries(paneIds.flatMap(paneId => {
        let snapshot = snapshots[paneId]
        if (!snapshot) return []
        let image = snapshot.image
        if (image.length > 65536) {
          let frame = nativeImage.createFromDataURL(image)
          while (image.length > 65536 && !frame.isEmpty() && frame.getSize().width > 1) {
            frame = frame.resize({ width: Math.max(1, Math.floor(frame.getSize().width / 2)) })
            image = `data:image/jpeg;base64,${frame.toJPEG(60).toString('base64')}`
          }
        }
        return image.length <= 65536 ? [[paneId, { image, capturedAt: snapshot.capturedAt }]] : []
      }))
    },
    closeSession: async (sessionId: string) => {
      if (interactiveOnly) throw new Error('INCLUDED_PANE_LIMIT')
      let session = model.sessions.find(session => session.id === sessionId && !session.ephemeral)
      if (!session) throw new Error('Remote session unavailable')
      controls.release(session.id)
      return await execute({ method: 'kill-session', args: { session: session.id, confirm: true } }) as { closed?: string; cancelled?: string }
    },
    closePage: async (sessionId: string, paneId: string) => {
      if (interactiveOnly) throw new Error('INCLUDED_PANE_LIMIT')
      let session = model.sessions.find(session => session.id === sessionId && !session.ephemeral)
      if (!session?.windows.some(window => window.panes.some(pane => pane.id === paneId))) throw new Error('Remote page unavailable')
      controls.release(session.id)
      return await execute({ method: 'kill-pane', args: { pane: paneId, confirm: true } }) as { closed?: string; cancelled?: string }
    },
    state: () => { clearRemoteSizes(); let sessions = model.sessions.filter(session => !session.ephemeral).map(session => ({ ...remoteSessionState(session), revision: management.sessionRevision(session.id) })); return { activity: activity.episodes(), capabilities: management.capabilities, sessions, navigation: remoteNavigation(), viewports: Object.fromEntries([...tabs.keys()].filter(pane => !remotePages.has(pane)).map(pane => [pane, remoteViewport(pane)])), controls: Object.fromEntries(sessions.map(session => [session.id, controls.get(session.id)])), attention: remote.attentions() } },
    workspace: (sessionId: string) => {
      let session = model.sessions.find(session => session.id === sessionId && !session.ephemeral)
      if (!session) return undefined
      let client = model.clients.find(client => client.sessionId === sessionId && client.id === (focusedClientId ?? model.lastFocusedClientId)) ?? model.clients.find(client => client.sessionId === sessionId)
      let window = session.windows.find(window => window.id === client?.windowId) ?? session.windows.slice().sort((a, b) => (b.lastVisitedAt ?? 0) - (a.lastVisitedAt ?? 0))[0]
      return { session:remoteSessionState(session), profiles: model.profiles.map(({ id, name }) => ({ id, name })), selection: { windowId: window.id, paneId: client?.paneId ?? window.panes[0]?.id ?? null, zoomedPaneId: client?.zoomedPaneId } }
    },
    manage: (options: Omit<Parameters<typeof createRemoteCapture>[0], 'contents'>) => createRemoteCapture(options),
    capture: async (pane: string, options: Omit<Parameters<typeof createRemoteCapture>[0], 'contents'>) => {
      let contents = tabs.get(pane)?.contents
      if (contents && !contents.isDestroyed() && contents.isCrashed()) throw new Error('Page process crashed. Reload to recover.')
      let capture: Awaited<ReturnType<typeof createRemoteCapture>> | undefined
      let live = await ensureLiveTab(pane)
      capture = await createRemoteCapture({ ...options, contents:live.contents, closed:() => {
        let captures = fingerprintCaptures.get(pane)
        if (capture && captures?.delete(capture) && !captures.size) {
          fingerprintCaptures.delete(pane)
          lastTabUse.set(pane, Date.now())
        }
        options.closed()
      } })
      let captures = fingerprintCaptures.get(pane) ?? new Set()
      captures.add(capture)
      fingerprintCaptures.set(pane,captures)
      return capture
    },
    acquire: (session: string, owner: string, takeover: boolean) => {
      let target = resolve(model.sessions, session, 'Session'), managed = managedSession(session)
      if (managed) {
        let connections = new Set(target.windows.flatMap(window => window.panes).filter(managedConnection).map(paneConnectionId))
        for (let peer of model.sessions) if (peer.id !== session && peer.windows.some(window => window.panes.some(pane => connections.has(paneConnectionId(pane))))) {
          let lease = controls.get(peer.id)
          if (lease && lease.owner !== owner) throw new Error('CONTROL_HELD')
        }
      }
      let lease = controls.acquire(session, owner, managed ? false : takeover); publish(); return lease
    },
    renew: controls.renew,
    release: (session: string, owner?: string) => { controls.release(session, owner); clearRemoteSizes(); publish() },
    disconnect: (owner: string) => { controls.disconnect(owner); clearRemoteSizes(); publish() },
    command: (owner: string, generation: number, command: Command) => {
      if (!['navigate', 'back', 'forward', 'reload', 'hard-reload', 'stop', 'click', 'type', 'key', 'permission.respond'].includes(command.method)) throw new Error('Remote command is not allowed')
      if (interactiveOnly && command.method === 'navigate') { let url = String(command.args?.url ?? ''); if (url !== 'about:blank' && !/^https?:\/\//.test(url)) throw new Error('INVALID_URL') }
      return remoteActor.run({ owner, generation }, () => execute(command))
    },
    input: async (owner: string, generation: number, pane: string, viewportGeneration: number, event: Electron.MouseInputEvent | Electron.MouseWheelInputEvent | Electron.KeyboardInputEvent) => {
      await ensureLiveTab(pane)
      controls.assert(paneById(model, pane).session.id, owner, generation)
      if (remoteViewport(pane)?.generation !== viewportGeneration) throw new Error('STALE_VIEWPORT')
      if (!['mouseDown', 'mouseUp', 'mouseMove', 'mouseWheel', 'keyDown', 'keyUp', 'char'].includes(event.type)) throw new Error('Invalid input')
      await remoteActor.run({ owner, generation }, async () => {
        if (event.type === 'mouseWheel') {
          let wheel = event as Electron.MouseWheelInputEvent
          await cdp(pane, 'Input.dispatchMouseEvent', { type: 'mouseWheel', x: wheel.x, y: wheel.y, deltaX: wheel.deltaX, deltaY: wheel.deltaY })
        } else if (event.type === 'mouseDown' || event.type === 'mouseUp' || event.type === 'mouseMove') {
          await cdp(pane, 'Input.dispatchMouseEvent', { type: { mouseDown: 'mousePressed', mouseUp: 'mouseReleased', mouseMove: 'mouseMoved' }[event.type], x: event.x, y: event.y, button: event.button ?? 'none', clickCount: event.clickCount ?? 1 })
        } else {
          let keyboard = event as Electron.KeyboardInputEvent
          let key = keyboard.keyCode
          let domKey = ({ Left: 'ArrowLeft', Right: 'ArrowRight', Up: 'ArrowUp', Down: 'ArrowDown' } as Record<string, string>)[key] ?? key
          let flags: Record<string, number> = { alt: 1, control: 2, meta: 4, shift: 8 }
          let modifiers = (keyboard.modifiers ?? []).reduce((value, modifier) => value | (flags[modifier] ?? 0), 0)
          let codes: Record<string, number> = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8, PageUp: 33, PageDown: 34, End: 35, Home: 36, Left: 37, Up: 38, Right: 39, Down: 40, Delete: 46 }
          await cdp(pane, 'Input.dispatchKeyEvent', { type: event.type, key: domKey, code: key.length === 1 ? `Key${key.toUpperCase()}` : domKey, modifiers, windowsVirtualKeyCode: codes[key] ?? key.toUpperCase().charCodeAt(0), ...(event.type === 'char' ? { text: key } : {}) })
        }
      })
      if (['mouseDown', 'mouseWheel', 'keyDown', 'char'].includes(event.type)) recordSessionActivity(pane)
    },
    text: async (owner: string, generation: number, pane: string, text: string) => {
      let live = await ensureLiveTab(pane)
      controls.assert(paneById(model, pane).session.id, owner, generation)
      if (typeof text !== 'string' || text.length > 16384) throw new Error('Invalid text')
      await live.contents.insertText(text)
      recordSessionActivity(pane)
    },
    resize: async (owner: string, generation: number, pane: string, width: number, height: number) => {
      let live = await ensureLiveTab(pane)
      controls.assert(paneById(model, pane).session.id, owner, generation)
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 320 || width > 1920 || height < 200 || height > 1080) throw new Error('Invalid viewport')
      let locked = lockedViewport(pane)
      if (locked) {
        if (locked.width !== width || locked.height !== height) throw new Error('Viewport is locked; unlock it before resizing')
        return remoteViewport(pane)
      }
      let previous = remoteSizes.get(pane)?.previous ?? live.view.getBounds()
      remoteSizes.set(pane, { width, height, previous, lease: generation })
      await scheduleVisuals()
      return remoteViewport(pane)
    },
  }
  let accountJobs = createAccountJobs({ directory: dataDirectory, changed: publish, exclusive: !!sharedProxyRoute, acquire: job => {
    assertAccountSeals(model)
    let seal = model.accountSeals?.[job.identity.paneId], identity = accountPaneIdentity(model, job.identity.paneId)
    if (accountBlocked(job.identity.connectionId) || !seal || seal.account !== job.account || accountFingerprint(identity) !== accountFingerprint(job.identity)) throw new Error('ACCOUNT_IDENTITY_CHANGED')
    let pane = lockedPaneInventory(model).find(pane => pane.key === job.identity.paneId)
    if (!pane || !plugins?.accountActions(pane.platform).some(action => action.id === job.action)) throw new Error('ACCOUNT_ACTION_UNAVAILABLE')
    let owner = 'account-job:' + job.id, session = job.identity.sessionId, lease = remote.acquire(session, owner, false), runId: string | undefined
    let renew = () => { assertAccountSeals(model); if (accountFingerprint(accountPaneIdentity(model, job.identity.paneId)) !== accountFingerprint(job.identity)) throw new Error('ACCOUNT_IDENTITY_CHANGED'); controls.renew(session, owner, lease.generation) }
    return { renew, release: () => { if (runId) scheduledActors.delete(runId); lastTabUse.set(pane.key, Date.now()); remote.release(session, owner) }, cancel: () => { if (runId) plugins?.cancel(runId) }, status: () => plugins?.runs().find(run => run.id === runId)?.status ?? 'failed', start: async guard => {
      let live = await ensureLiveTab(job.identity.paneId); await live.ready; guard(); live.muted = true; live.contents.setAudioMuted(true)
      let run = await plugins!.accountRun(pane.platform, job.action, { paneId: pane.key }, job.inputs, guard)
      runId = run.id; scheduledActors.set(run.id, { actor: { owner, generation: lease.generation }, pane: pane.key, guard })
    } }
  } })
  let mobility = createAccountMobility(dataDirectory, credentialEncryption, applyAccountMobility({ directory: dataDirectory, interactiveOnly, model, save: () => { writeModel(dataDirectory, model, bookmarkFile); if (process.platform !== 'win32') { let descriptor = fsSync.openSync(dataDirectory, 'r'); try { fsSync.fsyncSync(descriptor) } finally { fsSync.closeSync(descriptor) } }; save(); void scheduleVisuals(); publish() }, hostProxy, sharedProxyRoute, credentials: proxyCredentials,
    configure: async (platform, profile, operation) => {
      if (!plugins?.accountActions(platform).some(action => action.id === `bmux.${platform}/simulate`)) return undefined
      return plugins.accountConfiguration(platform, profile, operation)
    },
    socialHook: {
      read: async (plugin, profile) => socialHooks?.exportAccount(plugin, profile),
      write: async (plugin, profile, hook) => {
        if (!socialHooks) throw new Error('ACCOUNT_SOCIAL_HOOK_UNAVAILABLE')
        await socialHooks.importAccount(plugin, profile, hook)
      },
    },
    acquire: (session, owner) => { let lease = remote.acquire(session, owner, false); return { renew: () => controls.renew(session, owner, lease.generation), release: () => remote.release(session, owner) } },
    contents: async pane => (await ensureLiveTab(pane)).contents, dispose: disposeTab,
    retire: connection => { let browser = electronSession.fromPartition('persist:' + connection); accountNetworkBlocks.add(browser); browser.webRequest.onBeforeRequest((_request, callback) => callback({ cancel: true })); void proxyRelays.close(connection) },
    test: async (proxy, credentials) => { let probe = id('profile'); try { let relay = await proxyRelays.create(probe, proxy, credentials); return await testProxyRelay(relay, process.env.BMUX_PROXY_TEST_URL ?? 'https://ipwho.is/') } finally { await proxyRelays.close(probe) } },
  }))
  let accounts = { requiredProxyFingerprint: hostProxy && accountFingerprint(hostProxy), mobility: { ...mobility, publicKey: () => interactiveOnly ? undefined : mobility.publicKey() }, deviceStatus: (id: string) => { let { pane } = paneById(model, id), device = pane.device; return device ? { kind: 'mobile' as const, name: deviceLabel(device), platform: device.platform, locale: device.locale, timezone: device.timezone, deviceScaleFactor: device.deviceScaleFactor } : { kind: 'desktop' as const, name: 'Desktop', platform: process.platform, locale: app.getLocale(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } }, proxyStatus: (pane: string) => { let connection = paneConnectionId(paneById(model, pane).pane), proxy = hostProxy ?? connectionProfile(model, connection).proxy; return { ...(proxy ? { protocol: proxy.protocol, host: proxy.host, port: proxy.port, route: proxy.route } : {}), ...profileProxyTests[connection] } }, proxies: accountProxies, jobs: accountJobs, actions: () => lockedPaneInventory(model).map(pane => ({ key: pane.key, actions: plugins?.accountActions(pane.platform) ?? [] })), controlled: (pane: string) => accountBlocked(paneConnectionId(paneById(model, pane).pane)) || !!controls.get(paneById(model, pane).session.id), seal: async (account: string, identity: Parameters<typeof sealAccount>[2], valid = () => true) => {
    let { pane, session } = paneById(model, identity.paneId)
    controls.assert(session.id)
    let live = await ensureLiveTab(pane.id)
    await live.ready
    controls.assert(session.id)
    if (!valid()) throw new Error('ACCOUNT_REQUEST_EXPIRED')
    let device = pane.device ?? model.profiles.find(profile => profile.id === pane.profileId)?.device
    let headers = await live.contents.executeJavaScriptInIsolatedWorld(999, [{ code: `(async () => { let hints = navigator.userAgentData; return { userAgent: navigator.userAgent, locale: navigator.language, platform: navigator.platform, ...(hints ? { userAgentMetadata: { ...hints.toJSON(), ...await hints.getHighEntropyValues(['architecture','bitness','model','platformVersion','fullVersionList','wow64']) } } : {}) } })()` }])
    if (!valid()) throw new Error('ACCOUNT_REQUEST_EXPIRED')
    controls.assert(session.id)
    let seal = sealAccount(model, account, identity, { ...headers, chromeVersion: process.versions.chrome!, ...(device ? { userAgent: deviceUserAgent(device), locale: device.locale } : {}) })
    save()
    for (let { pane } of walkPanes(model)) if (managedConnection(pane)) refreshAgentInputLock(pane.id)
    publish()
    return { account: seal.account, headersHash: seal.headersHash, sealedAt: seal.sealedAt }
  } }
  return { accounts, activity, recordingTarget: (pane: string) => { let remote = remotePages.get(pane)?.view; return remote ? {pane:remote.pane,host:remote.hostId,session:remote.sessionId,generation:remote.generation} : {pane,...agentInfo(paneById(model,pane).pane)} }, recordingContents: async (pane: string) => (await ensureLiveTab(pane)).contents, get automaticUpdates() { return configuration?.automaticUpdates ?? true }, showMessageDialog, setAutomaticUpdates: (enabled: boolean) => configuration?.update(['automaticUpdates'], enabled), execute, executeHuman, state, overlayState, start, shutdown, sourceClient, clipboard: textClipboard, setBounds, createClient, openRemotePage, openExternalLink, preferredClient, remote, get model() { return model }, get tabCount() { return tabs.size } }
}
