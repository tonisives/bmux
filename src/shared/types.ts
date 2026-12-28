import type { PluginOverlayState } from './plugin-overlay'
import type { ExtensionToolbarItem } from './extension-details'
import type { FingerprintLock, FingerprintProfile, FingerprintStamp, FingerprintSyncState } from './fingerprint'
import type { BuildInfo } from './build-info'
import type { AgentInfo, AgentSettings } from './agent-info'
import type { RemoteView } from './remote'
import type { SiteSecurity } from './site-security'
import type { SearchApps } from './search-app'
import type { BrowserToolsState } from './browser-tools'
import type { KeyboardConfig } from './keyboard'
import type { BookmarkPluginSettings, PluginInfo, PluginPrompt, PluginRun } from './plugins'
import type { ClickModeSettings, ClickModeState } from './click-mode'
import type { AutomationSafetyState } from './automation'
export type StatusBarPosition = 'top' | 'bottom'
export type MemorySettings = { lazyRestore: boolean; idleUnloadMinutes: number; agentIdleUnloadMinutes: number; maxLoadedBackgroundPages: number }
export type Bookmark = { id: string; title: string; url?: string; children?: Bookmark[] }
export type BookmarkParameters = { values: Record<string, string>; hidden: string[] }
export type BookmarkParameterSettings = Record<string, Record<string, BookmarkParameters>>
export type HistoryEntry = { url: string; title: string; visitedAt: number }
export type ProxyProtocol = 'http' | 'https' | 'socks5'
export type ProfileProxy = { protocol: ProxyProtocol; host: string; port: number; authenticated: boolean; route?: string }
export type ProfileConnection = { id: string; proxy?: ProfileProxy; seedFrom?: string }
export type DevicePlatform = 'android' | 'ios'
export type DeviceOrientation = 'portrait' | 'landscape'
export type DevicePreset = 'pixel-8' | 'galaxy-s24' | 'iphone-15-pro' | 'iphone-15-pro-max' | 'custom'
export type DeviceGeolocation = { latitude: number; longitude: number; accuracy: number }
export type DevicePersona = { preset: DevicePreset; platform: DevicePlatform; width: number; height: number; deviceScaleFactor: number; orientation: DeviceOrientation; locale: string; timezone: string; geolocation?: DeviceGeolocation }
export type Profile = { fingerprintLock?: FingerprintLock; id: string; name: string; background: boolean; proxy?: ProfileProxy; connectionId?: string; connections?: ProfileConnection[]; device?: DevicePersona; bookmarks?: Bookmark[]; history?: HistoryEntry[]; braveSource?: { root: string; directory: string } }
export type Pane = AgentInfo & { muted?: boolean; fingerprint?: FingerprintStamp; lastAgentInteraction?: AgentInfo & { lastUsed: number }; bookmarkSource?: { profileId: string; bookmarkId: string }; lastUsedBy?: 'agent' | 'human'; lastActivityAt?: number; id: string; profileId: string; connectionId?: string; url: string; title: string; zoom: number; device?: DevicePersona; skipInitialAddress?: boolean; openerPaneId?: string; backToOpener?: boolean; keepAlive?: boolean; adblock?: boolean }
export type Layout = { kind: 'pane'; paneId: string } | { kind: 'split'; id: string; axis: 'horizontal' | 'vertical'; ratio: number; first: Layout; second: Layout }
export type FloatingPane = { paneId: string; x: number; y: number; width: number; height: number; dock?: { siblingIds: string[]; axis: 'horizontal' | 'vertical'; ratio: number; before: boolean } }
export type FloatingMemory = { x: number; y: number; width: number; height: number; workspaceWidth: number; workspaceHeight: number }
export type ViewportSize = { width: number; height: number }
export type InternalWindow = { id: string; number?: number; name: string; lastVisitedAt?: number; automaticName?: boolean; pinned?: boolean; locked?: boolean; lockedViewports?: Record<string, ViewportSize>; layout: Layout | null; panes: Pane[]; floating?: FloatingPane[]; lastFloating?: FloatingMemory }
export type WorkspaceSession = { createdAt?: number; remote?: { clientId: string; hostId: string; sessionId: string; generation: string }; lastActivityAt?: number; id: string; name: string; defaultProfileId: string; device?: DevicePersona; private?: boolean; ephemeral?: boolean; profileExplicit?: boolean; windows: InternalWindow[] }
export type Client = { readOnly?: boolean; ignoreSize?: boolean; keyTable?: string; id: string; sessionId: string; sessionHistory?: string[]; windowId: string; windowHistory?: string[]; windowZooms?: Record<string, string>; paneId: string | null; zoomedPaneId?: string | null; width: number; height: number }
export type SavedLayout = { name: string; window: InternalWindow }
export type AccountSeal = { account: string; identity: { sessionId: string; windowId: string; paneId: string; profileId: string; connectionId: string; viewport: ViewportSize; locked: true; network: string; settingsHash: string }; userAgent: string; chromeVersion: string; locale?: string; platform?: string; userAgentMetadata?: Record<string, unknown>; device?: DevicePersona; sealedAt: string; headersHash: string }
export type Model = { fingerprintSync?: FingerprintSyncState; fingerprints?: FingerprintProfile[]; accountRetired?: Record<string, string>; accountStaged?: Record<string, string>; accountHandoffs?: Record<string, Record<string, unknown>>; accountSeals?: Record<string, AccountSeal>; recentViewports?: (ViewportSize & { zoom: number })[]; version: 2; profiles: Profile[]; sessions: WorkspaceSession[]; clients: Client[]; lastFocusedClientId?: string; layouts: SavedLayout[]; closedSessionProfiles?: Record<string, string>; newSessionProfileId?: string; remoteOperations?: { owner: string; request: string; hash: string; at: number; result: unknown }[] }
export type MediaDevice = 'audio' | 'video'
export type SoundSetting = 'allow' | 'ask'
export type Permission = { id: string; profileId: string; origin: string; permission: string; paneId: string; mediaDevices?: MediaDevice[] }
export type Download = { id: string; profileId: string; name: string; path: string; state: string; received: number; total: number; paused: boolean; canResume: boolean; active: boolean }
export type ProfileCacheState = { bytes: number; limit: number; checkedAt: number }
export type ProfileProxyTestState = { ip: string; region?: string; checkedAt: number }
export type ProfileProxyFailureState = { error: string; failedAt: number; retrying?: boolean }
export type NavigationProxyHint = { hostname: string; local: boolean; required: boolean }
export type Snapshot = { image: string; capturedAt: number }
export type FindResult = { requestId: number; text: string; matches: number; activeMatchOrdinal: number; finalUpdate: boolean }
export type NavigationStack = { activeIndex: number; entries: { title: string; url: string }[] }
export type MessageDialogOptions = { message: string; detail?: string; buttons?: string[]; defaultId?: number; cancelId?: number; stacked?: boolean }
export type DialogPrompt = { id: string; message: string; detail?: string; buttons: string[]; defaultId: number; cancelId: number; stacked?: boolean }
export type PublicState = { extensionToolbar?: Record<string, ExtensionToolbarItem[]>; fingerprintScope?: string; fingerprintConflicts?: string[]; browseRecording?: { enabled: boolean; manual: boolean; error?: string }; nativePagePanes?: string[]; viewportPanModes?: string[]; pluginOverlay?: PluginOverlayState; remotePreviews?: RemotePreviewSettings; agentFeedback?: AgentFeedbackSettings; lockedAgentPanes?: string[]; agentLockOverrides?: Record<string, number>; hiddenAgentCursors?: string[]; automationAgents?: AgentSettings; activeAgents?: (AgentInfo & { paneId: string; lastUsed: number })[]; remoteViews?: Record<string, RemoteView>; remoteSizes?: Record<string, { width: number; height: number }>; bookmarkPlugins?: BookmarkPluginSettings; bookmarkPluginErrors?: Record<string, string>; dialogPrompt?: DialogPrompt; dismissedPermissions?: string[]; automationSafety?: AutomationSafetyState; remoteControl?: Record<string, { owner: string; expires: number; generation: number } | undefined>; searchApps?: SearchApps; memory?: MemorySettings; security?: Record<string, SiteSecurity>; findResults?: Record<string, FindResult>; browserTools?: BrowserToolsState; plugins?: PluginInfo[]; pluginRuns?: PluginRun[]; pluginPrompt?: PluginPrompt; bookmarkParameters?: BookmarkParameterSettings; accessibility?: boolean; clickMode?: ClickModeSettings; clickModeState?: ClickModeState; statusBar?: StatusBarPosition; showBuildId?: boolean; buildInfo?: BuildInfo; showTabCloseButtons?: boolean; sound?: SoundSetting; showDarkModeButton?: boolean; vimEditing?: boolean; labs?: { pageMotions: boolean }; keyboard?: KeyboardConfig; configPath?: string; configError?: string | null; startupNotice?: string; model: Model; clientId: string; focusedClientId: string | null; snapshots: Record<string, Snapshot>; crashes: Record<string, string>; navigationProxyHints?: Record<string, NavigationProxyHint>; loading: Record<string, boolean>; audio: Record<string, { playing: boolean; muted: boolean }>; favicons: Record<string, string>; pendingUrls: Record<string, string>; navigation: Record<string, NavigationStack>; permissions: Permission[]; downloads: Download[]; profileCaches: Record<string, ProfileCacheState>; profileProxyTests: Record<string, ProfileProxyTestState>; profileProxyFailures: Record<string, ProfileProxyFailureState> }
export type Command = { method: string; args?: Record<string, unknown>; inputSource?: 'human' }
export type Bounds = { scrollX?: number; scrollY?: number; paneBounds?: { x: number; y: number; width: number; height: number }; paneId: string; x: number; y: number; width: number; height: number }
export type { RemoteSessionListing } from './remote-sessions'
import type { RemoteSessionListing } from './remote-sessions'
import type { RemotePreviewSettings, RemotePreviewRequest } from './remote-preview-settings'
export type Bridge = {
  clipboard: (text?: string) => Promise<string>
  controls: (listener: (control: string, paneId?: string) => void) => () => void
  viewportScroll: (listener: (paneId: string, x: number, y: number) => void) => () => void
  linkPreview: (listener: (url: string) => void) => () => void
  overlayState: () => Promise<PluginOverlayState | undefined>
  subscribeOverlay: (listener: (overlay: PluginOverlayState | undefined) => void) => () => void
  state: () => Promise<PublicState>
  command: (command: Command) => Promise<unknown>
  remoteSessions: () => Promise<RemoteSessionListing>
  remoteSessionPreviews: (host: string, session: string, request?: RemotePreviewRequest) => Promise<Record<string, Snapshot>>
  closeRemoteSession: (host: string, session: string) => Promise<void>
  closeRemotePage: (host: string, session: string, pane: string) => Promise<void>
  openRemote: (host?: string, session?: string, pane?: string) => Promise<void>
  remoteAccount: <T>(path: string, body?: unknown, method?: 'GET' | 'POST' | 'PATCH' | 'DELETE') => Promise<T>
  openRemoteBilling: (url: string) => Promise<void>
  bounds: (bounds: Bounds[]) => void
  subscribe: (listener: (state: PublicState) => void) => () => void
}
import type { AgentFeedbackSettings } from './agent-feedback'
