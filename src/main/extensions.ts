import { BrowserWindow, nativeImage } from 'electron'
import type { BaseWindow, Extension, Session, WebContents } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createExtensionCompatibility } from './extension-compatibility'
import type { ExtensionHostOptions } from './extension-compatibility'
import { findExtension } from './extension-lookup'
import { extensionDetails, extensionIconPath } from '../shared/extension-details'
import type { ExtensionToolbarItem } from '../shared/extension-details'
import { prepareBitwardenPackage } from './bitwarden-extension'
import { bitwardenAccountsScript, bitwardenCopyScript, bitwardenName, bitwardenSignedInAt, bitwardenSignedOutScript, bitwardenSignInValues, bitwardenStoragePage } from './bitwarden-sign-in'
import type { BitwardenAccounts } from './bitwarden-sign-in'

type Entry = { profile: string; path: string; id?: string; name?: string; version?: string; worker?: string; enabled?: boolean; shareSignIn?: boolean; toolbar?: boolean; error?: string }
type Manifest = { action?: { default_popup?: string }; browser_action?: { default_popup?: string }; options_ui?: { page?: string }; options_page?: string }
type ActiveTab = { contents: WebContents; parent: BaseWindow }

export let createExtensions = (directory: string, options: (profile: string) => ExtensionHostOptions, toolbarChanged: () => void = () => undefined) => {
  let file = path.join(directory, 'extensions.json')
  let entries: Entry[] = []
  let privateEntries = new Map<string, Entry[]>()
  let registryError: string | undefined
  let sessions = new Map<string, Session>()
  let attached = new Set<string>()
  let pending = new Map<string, Promise<void>>()
  let popups = new Map<string, BrowserWindow>()
  let compatibility = new Map<string, ReturnType<typeof createExtensionCompatibility>>()
  let tracked = new Map<WebContents, { profile: string; parent: BaseWindow; selected: boolean }>()
  let ensureCompatibility = (profile: string, session: Session) => {
    let host = compatibility.get(profile)
    if (host) return host
    host = createExtensionCompatibility(session, options(profile))
    compatibility.set(profile, host)
    for (let [contents, tab] of tracked) if (tab.profile === profile && !contents.isDestroyed()) host.track(contents, tab.parent, tab.selected)
    return host
  }
  let track = (profile: string, contents: WebContents, parent: BaseWindow, selected = false) => {
    if (!tracked.has(contents)) contents.once('destroyed', () => tracked.delete(contents))
    tracked.set(contents, { profile, parent, selected })
    compatibility.get(profile)?.track(contents, parent, selected)
  }
  let queue: Promise<unknown> = Promise.resolve()
  let ready = fs.readFile(file, 'utf8').then(text => {
    let value: unknown = JSON.parse(text)
    if (!Array.isArray(value) || value.some(item => typeof item?.profile !== 'string' || typeof item?.path !== 'string' || !path.isAbsolute(item.path) || (item.enabled !== undefined && typeof item.enabled !== 'boolean') || (item.shareSignIn !== undefined && typeof item.shareSignIn !== 'boolean') || (item.toolbar !== undefined && typeof item.toolbar !== 'boolean') || ['id', 'name', 'version', 'worker'].some(key => item[key] !== undefined && typeof item[key] !== 'string'))) throw new Error('Invalid extensions.json')
    entries = value.map(item => ({ profile: item.profile, path: item.path, id: item.id, name: item.name, version: item.version, worker: item.worker, enabled: item.enabled !== false, ...(item.shareSignIn === false ? { shareSignIn: false } : {}), ...(item.toolbar ? { toolbar: true } : {}) }))
  }).catch(error => { if (error.code !== 'ENOENT') registryError = 'Could not read extensions.json; repair or remove it before changing installed extensions' })
  let serial = <T>(operation: () => Promise<T>) => {
    let next = queue.then(operation)
    queue = next.catch(() => undefined)
    return next
  }
  let toolbar: Record<string, ExtensionToolbarItem[]> = {}
  let icons = new Map<string, string | undefined>()
  let extensionIcon = (extension: Extension) => {
    let key = `${extension.path}\n${extension.version}`
    if (icons.has(key)) return icons.get(key)
    let icon = extensionIconPath(extension.manifest)
    let location = icon && path.join(extension.path, icon)
    let image = location && location.startsWith(extension.path + path.sep) ? nativeImage.createFromPath(location) : undefined
    let url = image && !image.isEmpty() ? (image.getSize().width > 32 ? image.resize({ width: 32, height: 32, quality: 'best' }) : image).toDataURL() : undefined
    icons.set(key, url)
    return url
  }
  let refreshToolbar = () => {
    toolbar = {}
    for (let entry of entries) {
      let extension = entry.toolbar && entry.enabled !== false && entry.id ? sessions.get(entry.profile)?.extensions.getExtension(entry.id) : undefined
      if (extension && popupPage(extension)) (toolbar[entry.profile] ??= []).push({ id: extension.id, name: extension.name, icon: extensionIcon(extension) })
    }
    toolbarChanged()
  }
  let persist = async () => {
    await fs.mkdir(directory, { recursive: true })
    await fs.writeFile(`${file}.tmp`, JSON.stringify(entries.map(({ profile, path, id, name, version, worker, enabled, shareSignIn, toolbar }) => ({ profile, path, id, name, version, worker, enabled: enabled !== false, ...(shareSignIn === false ? { shareSignIn } : {}), ...(toolbar ? { toolbar } : {}) })), null, 2), { mode: 0o600 })
    await fs.rename(`${file}.tmp`, file)
    refreshToolbar()
  }
  let loadInstalled = async (session: Session, location: string, previous?: Entry) => {
    let worker = await prepareBitwardenPackage(directory, location)
    let extension = await session.extensions.loadExtension(location)
    // Chromium keeps running its stored copy of a worker until the extension's
    // version changes. Removing the extension drops that copy, not its data.
    if (previous && previous.worker !== worker) {
      session.extensions.removeExtension(extension.id)
      extension = await session.extensions.loadExtension(location)
    }
    return { extension, worker }
  }
  let attach = (profile: string, session: Session, sourceProfile?: string) => {
    let existing = pending.get(profile)
    if (existing) return existing
    sessions.set(profile, session)
    let loading = ready.then(async () => {
      if (sourceProfile && sourceProfile !== profile) await serial(async () => {
        if (entries.some(entry => entry.profile === profile)) return
        let inherited = entries.filter(entry => entry.profile === sourceProfile).map(entry => ({ ...entry, profile }))
        if (inherited.length) { entries.push(...inherited); await persist() }
      })
      if (entries.some(entry => entry.profile === profile && entry.enabled !== false)) ensureCompatibility(profile, session)
      let workersChanged = false
      for (let entry of entries.filter(entry => entry.profile === profile && entry.enabled !== false)) {
        try {
          let { extension, worker } = await loadInstalled(session, entry.path, entry)
          if (entry.worker !== worker) workersChanged = true
          Object.assign(entry, { id: extension.id, name: extension.name, version: extension.version, worker })
        }
        catch (error) { entry.error = error instanceof Error ? error.message : 'Extension could not be loaded' }
      }
      // Queued changes can be waiting for this attach, so do not wait for them.
      if (workersChanged) void serial(persist).catch(() => undefined)
      attached.add(profile)
      refreshToolbar()
      requestSignInShare()
    })
    pending.set(profile, loading)
    return loading
  }
  let attachPrivate = (key: string, session: Session) => {
    sessions.set(key, session)
    return ready
  }
  let getSession = async (profile: string) => {
    await ready
    await pending.get(profile)
    let session = sessions.get(profile)
    if (!session) throw new Error('Extension profile is not initialized')
    return session
  }
  let popupPage = (extension: Extension) => { let manifest = extension.manifest as Manifest; return manifest.action?.default_popup ?? manifest.browser_action?.default_popup }
  let describe = (extension: Extension) => {
    let manifest = extension.manifest as Manifest
    return { ...extensionDetails(manifest), id: extension.id, name: extension.name, version: extension.version, path: extension.path, enabled: true, hasPopup: !!popupPage(extension), hasOptions: !!(manifest.options_ui?.page ?? manifest.options_page) }
  }
  // Sharing is one setting for all profiles. Every Bitwarden entry stores it, so
  // one entry that has it off turns it off everywhere.
  let sharingOff = () => entries.some(entry => entry.shareSignIn === false)
  let signInSetting = (entry: Entry) => entry.name === bitwardenName ? { shareSignIn: !sharingOff() } : {}
  let list = async (profile: string) => {
    let session = await getSession(profile)
    let extensions = await Promise.all(entries.filter(entry => entry.profile === profile).map(async entry => {
      let loaded = entry.id ? session.extensions.getExtension(entry.id) : undefined
      if (loaded) return { ...describe(loaded), ...signInSetting(entry), ...(popupPage(loaded) ? { toolbar: entry.toolbar === true } : {}) }
      let manifest = await fs.readFile(path.join(entry.path, 'manifest.json'), 'utf8').then(text => JSON.parse(text)).catch(() => null)
      if (typeof manifest?.description === 'string' && manifest.default_locale) {
        let message = /^__MSG_(.+)__$/.exec(manifest.description)
        if (message) {
          let messages = await fs.readFile(path.join(entry.path, '_locales', manifest.default_locale, 'messages.json'), 'utf8').then(text => JSON.parse(text)).catch(() => ({}))
          let localized = Object.entries(messages).find(([key]) => key.toLowerCase() === message[1].toLowerCase())?.[1] as { message?: string } | undefined
          manifest.description = localized?.message ?? ''
        }
      }
      return { ...extensionDetails(manifest), id: entry.id ?? entry.path, name: entry.name ?? manifest?.name ?? path.basename(entry.path), version: entry.version ?? manifest?.version ?? '', path: entry.path, enabled: entry.enabled !== false, hasPopup: false, hasOptions: false, error: entry.error, ...signInSetting(entry) }
    }))
    let paths = new Set(entries.filter(entry => entry.profile === profile).map(entry => entry.path))
    let available = await Promise.all([...new Set(entries.filter(entry => entry.profile !== profile && !paths.has(entry.path)).map(entry => entry.path))].map(async location => {
      let loaded = [...sessions.values()].flatMap(item => item.extensions.getAllExtensions()).find(extension => extension.path === location)
      if (loaded) return { name: loaded.name, version: loaded.version, path: location }
      try {
        let manifest = JSON.parse(await fs.readFile(path.join(location, 'manifest.json'), 'utf8')) as { name?: string; version?: string; default_locale?: string }
        let name = manifest.name ?? path.basename(location)
        let message = /^__MSG_(.+)__$/.exec(name)
        if (message && manifest.default_locale) {
          let messages = JSON.parse(await fs.readFile(path.join(location, '_locales', manifest.default_locale, 'messages.json'), 'utf8')) as Record<string, { message: string }>
          name = Object.entries(messages).find(([key]) => key.toLowerCase() === message[1].toLowerCase())?.[1].message ?? name
        }
        return { name, version: manifest.version ?? '', path: location }
      } catch { return null }
    }))
    return { extensions, available: available.filter(item => item !== null).sort((a, b) => a.name.localeCompare(b.name)), errors: [...(registryError ? [{ path: file, error: registryError }] : []), ...entries.filter(entry => entry.profile === profile && entry.error).map(({ path, error }) => ({ path, error }))] }
  }
  let listPrivate = async (key: string) => {
    let session = await getSession(key)
    let installed = privateEntries.get(key) ?? []
    let extensions = await Promise.all(installed.map(async entry => {
      let loaded = entry.id ? session.extensions.getExtension(entry.id) : undefined
      if (loaded) return describe(loaded)
      let manifest = await fs.readFile(path.join(entry.path, 'manifest.json'), 'utf8').then(text => JSON.parse(text)).catch(() => null)
      return { ...extensionDetails(manifest), id: entry.id ?? entry.path, name: entry.name ?? manifest?.name ?? path.basename(entry.path), version: entry.version ?? manifest?.version ?? '', path: entry.path, enabled: false, hasPopup: false, hasOptions: false, error: entry.error }
    }))
    let paths = new Set(installed.map(entry => entry.path))
    let available = [...new Map(entries.filter(entry => !paths.has(entry.path)).map(entry => [entry.path, { name: entry.name ?? path.basename(entry.path), version: entry.version ?? '', path: entry.path }])).values()].sort((a, b) => a.name.localeCompare(b.name))
    return { extensions, available, errors: installed.filter(entry => entry.error).map(({ path, error }) => ({ path, error })) }
  }
  let enablePrivate = (key: string, location: string) => serial(async () => {
    let session = await getSession(key)
    let sources = [...new Map(entries.map(entry => [entry.path, entry])).values()]
    let source = sources.find(entry => entry.path === location) ?? findExtension(sources.filter(entry => entry.id && entry.name).map(entry => ({ ...entry, id: entry.id!, name: entry.name! })), location)
    if (!source) throw new Error('Extension is not installed in a regular profile')
    let installed = privateEntries.get(key) ?? []
    let previous = installed.find(entry => entry.path === source.path)
    let loaded = previous?.id ? session.extensions.getExtension(previous.id) : undefined
    if (loaded) return describe(loaded)
    ensureCompatibility(key, session)
    await prepareBitwardenPackage(directory, source.path)
    let extension = await session.extensions.loadExtension(source.path)
    let entry: Entry = { profile: key, path: source.path, id: extension.id, name: extension.name, version: extension.version, enabled: true }
    privateEntries.set(key, [...installed.filter(item => item !== previous), entry])
    return describe(extension)
  })
  let disablePrivate = (key: string, query: string) => serial(async () => {
    let session = await getSession(key)
    let installed = privateEntries.get(key) ?? []
    let found = installed.find(entry => entry.path === query) ?? findExtension(installed.filter(entry => entry.name && entry.id).map(entry => ({ ...entry, id: entry.id!, name: entry.name! })), query)
    let entry = found && installed.find(item => item.path === found.path)
    if (!entry) throw new Error('Extension is not enabled in this private session')
    unload(session, entry)
    privateEntries.set(key, installed.filter(item => item !== entry))
    return { id: entry.id ?? entry.path, enabled: false }
  })
  let closePrivate = (key: string) => {
    for (let [popupKey, popup] of popups) if (popupKey.startsWith(`${key}:`)) { if (!popup.isDestroyed()) popup.destroy(); popups.delete(popupKey) }
    let session = sessions.get(key)
    if (session) for (let entry of privateEntries.get(key) ?? []) unload(session, entry)
    privateEntries.delete(key)
    sessions.delete(key)
    compatibility.get(key)?.dispose()
    compatibility.delete(key)
    for (let [contents, tab] of tracked) if (tab.profile === key) tracked.delete(contents)
  }
  let load = (profile: string, location: string) => serial(async () => {
    let session = await getSession(profile)
    if (registryError) throw new Error(registryError)
    if (!path.isAbsolute(location)) throw new Error('Use an absolute path to an unpacked extension directory')
    let canonical = await fs.realpath(location)
    let manifest = JSON.parse(await fs.readFile(path.join(canonical, 'manifest.json'), 'utf8'))
    if (![2, 3].includes(manifest.manifest_version)) throw new Error('Expected a Manifest V2 or V3 extension')
    ensureCompatibility(profile, session)
    let previous = entries.find(entry => entry.profile === profile && entry.path === canonical)
    if (previous?.id) {
      let extension = session.extensions.getExtension(previous.id)
      if (extension) return describe(extension)
    }
    let { extension, worker } = await loadInstalled(session, canonical, previous)
    let entry: Entry = { profile, path: canonical, id: extension.id, name: extension.name, version: extension.version, worker, enabled: true, ...(extension.name === bitwardenName && sharingOff() ? { shareSignIn: false } : {}), ...(previous?.toolbar ? { toolbar: true } : {}) }
    let before = entries.slice()
    entries = entries.filter(item => item !== previous)
    entries.push(entry)
    try { await persist() } catch (error) { entries = before; session.extensions.removeExtension(extension.id); throw error }
    if (extension.name === bitwardenName) requestSignInShare()
    return describe(extension)
  })
  let installedEntry = async (profile: string, id: string) => {
    let installed = (await list(profile)).extensions
    let found = installed.find(extension => extension.path === id) ?? findExtension(installed, id)
    let entry = found && entries.find(entry => entry.profile === profile && entry.path === found.path)
    if (!entry) throw new Error('Extension is not installed in this profile')
    return entry
  }
  let unload = (session: Session, entry: Entry) => {
    if (!entry.id) return
    for (let window of BrowserWindow.getAllWindows()) {
      if (window.webContents.session === session && window.webContents.getURL().startsWith(`chrome-extension://${entry.id}/`)) window.destroy()
    }
    session.extensions.removeExtension(entry.id)
  }
  let inExtension = async <T>(session: Session, id: string, script: string) => {
    let window = new BrowserWindow({ show: false, webPreferences: { session, nodeIntegration: false, contextIsolation: true, sandbox: true } })
    window.webContents.setAudioMuted(true)
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    try {
      await window.loadURL(`chrome-extension://${id}/${bitwardenStoragePage}`)
      return await window.webContents.executeJavaScript(script) as T
    } finally { if (!window.isDestroyed()) window.destroy() }
  }
  // Storage keeps accounts after sign-out, so a copy that has had one is never
  // signed in again by bmux.
  let hadAccount = new Set<string>()
  let shareSignIn = async () => {
    if (sharingOff()) return
    let copies = (await Promise.all(entries.map(async entry => {
      let session = sessions.get(entry.profile)
      let extension = entry.id ? session?.extensions.getExtension(entry.id) : undefined
      if (!session || !extension || entry.name !== bitwardenName || entry.enabled === false || !attached.has(entry.profile)) return []
      if (!await fs.access(path.join(entry.path, bitwardenStoragePage)).then(() => true, () => false)) return []
      return [{ entry, session, extension, key: `${entry.profile}\n${extension.id}` }]
    }))).flat()
    let accounts = async (copy: typeof copies[number]) => {
      // One unreadable copy must not stop the others.
      let state = await inExtension<BitwardenAccounts>(copy.session, copy.extension.id, bitwardenAccountsScript).catch(() => undefined)
      return state?.ready ? state : undefined
    }
    let targets: typeof copies = []
    for (let copy of copies.filter(copy => !hadAccount.has(copy.key))) {
      let state = await accounts(copy)
      if (state?.accounts === null) targets.push(copy)
      else if (state) hadAccount.add(copy.key)
    }
    if (!targets.length) return
    let sources: (typeof copies[number] & { syncedAt: number })[] = []
    for (let copy of copies.filter(copy => hadAccount.has(copy.key))) {
      let state = await accounts(copy)
      let syncedAt = state && bitwardenSignedInAt(state)
      if (syncedAt !== undefined) sources.push({ ...copy, syncedAt })
    }
    let saved = new Map<string, Record<string, unknown>>()
    for (let target of targets) {
      let source = sources.filter(source => source.extension.version === target.extension.version).sort((a, b) => b.syncedAt - a.syncedAt)[0]
      if (!source) continue
      let values = saved.get(source.key) ?? bitwardenSignInValues(await inExtension<Record<string, unknown>>(source.session, source.extension.id, 'chrome.storage.local.get(null)'))
      saved.set(source.key, values)
      // Write and restart between registry changes, which can remove the target.
      await serial(async () => {
        let { entry, session, extension } = target
        if (!entries.includes(entry) || entry.enabled === false || sharingOff() || !session.extensions.getExtension(extension.id)) return
        let copied = await inExtension<boolean>(session, extension.id, bitwardenCopyScript(values))
        hadAccount.add(target.key)
        if (!copied) return
        // Start Bitwarden again so it reads the copied accounts.
        unload(session, entry)
        entry.id = (await session.extensions.loadExtension(entry.path)).id
      })
    }
  }
  // Waiting for a new Bitwarden must not hold registry changes, so shares run
  // in their own queue.
  let sharing: Promise<void> = Promise.resolve()
  let shareQueued = false
  let requestSignInShare = () => {
    if (shareQueued) return
    shareQueued = true
    sharing = sharing.then(() => { shareQueued = false; return shareSignIn() }).catch(error => console.warn('bmux: Could not share the Bitwarden sign-in', error))
  }
  let removeSignIn = async (entry: Entry) => {
    if (!entry.id) return
    let session = sessions.get(entry.profile)
    // Bitwarden has not run in this profile since bmux started, so nothing has
    // its storage open.
    if (!session) return fs.rm(path.join(directory, 'Partitions', entry.profile, 'Local Extension Settings', entry.id), { recursive: true, force: true })
    if (!attached.has(entry.profile)) throw new Error('Profile is still starting')
    if (!session.extensions.getExtension(entry.id)) {
      ensureCompatibility(entry.profile, session)
      await session.extensions.loadExtension(entry.path)
    }
    try { await inExtension(session, entry.id, 'chrome.storage.local.clear()') }
    // Unloading also drops the vault that a running Bitwarden holds in memory.
    finally {
      unload(session, entry)
      if (entry.enabled !== false) entry.id = (await session.extensions.loadExtension(entry.path)).id
    }
    if (entry.enabled !== false && !await inExtension<boolean>(session, entry.id, bitwardenSignedOutScript)) throw new Error('Bitwarden saved its sign-in again')
    hadAccount.delete(`${entry.profile}\n${entry.id}`)
  }
  let bitwardenProfiles = async () => {
    await ready
    return entries.filter(entry => entry.name === bitwardenName).map(entry => entry.profile)
  }
  let setShareSignIn = async (enabled: boolean, signOut: string[] = []) => {
    if (enabled && signOut.length) throw new Error('Turn off sign-in sharing to remove sign-ins')
    // Starting a profile can queue registry changes, so wait for it outside the queue.
    await Promise.all([ready, ...signOut.map(profile => pending.get(profile))])
    return serial(async () => {
      if (registryError) throw new Error(registryError)
      let copies = entries.filter(entry => entry.name === bitwardenName)
      if (!copies.length) throw new Error('Bitwarden is not installed')
      let before = copies.map(entry => entry.shareSignIn)
      for (let entry of copies) { if (enabled) delete entry.shareSignIn; else entry.shareSignIn = false }
      try { await persist() } catch (error) {
        copies.forEach((entry, index) => { if (before[index] === undefined) delete entry.shareSignIn; else entry.shareSignIn = before[index] })
        throw error
      }
      if (enabled) requestSignInShare()
      let failed: string[] = []
      for (let entry of copies.filter(entry => signOut.includes(entry.profile))) {
        try { await removeSignIn(entry) } catch (error) {
          console.warn('bmux: Could not remove a Bitwarden sign-in', error)
          failed.push(entry.profile)
        }
      }
      return { shareSignIn: enabled, failed }
    })
  }
  let setToolbar = (profile: string, id: string, enabled: boolean) => serial(async () => {
    let session = await getSession(profile)
    if (registryError) throw new Error(registryError)
    let entry = await installedEntry(profile, id)
    let extension = entry.id ? session.extensions.getExtension(entry.id) : undefined
    if (enabled && !(extension && popupPage(extension))) throw new Error('Only an enabled extension with a popup can show next to the URL bar')
    let before = entry.toolbar
    entry.toolbar = enabled
    try { await persist() } catch (error) { entry.toolbar = before; throw error }
    return { id: entry.id ?? entry.path, toolbar: enabled }
  })
  let enable = (profile: string, id: string) => serial(async () => {
    let session = await getSession(profile)
    if (registryError) throw new Error(registryError)
    let entry = await installedEntry(profile, id)
    let loaded = entry.id ? session.extensions.getExtension(entry.id) : undefined
    if (loaded) return describe(loaded)
    ensureCompatibility(profile, session)
    let { extension, worker } = await loadInstalled(session, entry.path, entry)
    let before = { ...entry }
    Object.assign(entry, { enabled: true, id: extension.id, name: extension.name, version: extension.version, worker, error: undefined })
    try { await persist() } catch (error) { entries[entries.indexOf(entry)] = before; unload(session, { ...entry, id: extension.id }); throw error }
    if (extension.name === bitwardenName) requestSignInShare()
    return describe(extension)
  })
  let disable = (profile: string, id: string) => serial(async () => {
    let session = await getSession(profile)
    if (registryError) throw new Error(registryError)
    let entry = await installedEntry(profile, id)
    let before = { ...entry }
    entry.enabled = false
    entry.error = undefined
    try { await persist() } catch (error) { entries[entries.indexOf(entry)] = before; throw error }
    unload(session, entry)
    return { id: entry.id ?? entry.path, enabled: false }
  })
  let remove = (profile: string, id: string) => serial(async () => {
    let session = await getSession(profile)
    if (registryError) throw new Error(registryError)
    let entry = await installedEntry(profile, id)
    let before = entries.slice()
    entries = entries.filter(item => item !== entry)
    try { await persist() } catch (error) { entries = before; throw error }
    unload(session, entry)
    return { removed: id }
  })
  let open = async (profile: string, id: string, activate: boolean, activeTab?: ActiveTab, page: 'popup' | 'options' = 'popup') => {
    let session = await getSession(profile)
    let all = session.extensions.getAllExtensions()
    let extension = findExtension(all, id)
    if (!extension) throw new Error('Extension is not installed in this profile')
    let manifest = extension.manifest as Manifest
    let popupPath = page === 'options' ? manifest.options_ui?.page ?? manifest.options_page : popupPage(extension)
    if (!popupPath) throw new Error(`Extension has no ${page} page`)
    let origin = `chrome-extension://${extension.id}`
    let url = new URL(popupPath, `${origin}/`)
    if (url.protocol !== 'chrome-extension:' || url.hostname !== extension.id) throw new Error('Invalid extension page URL')
    let skipBitwardenIntro = page === 'popup' && extension.name === bitwardenName && extension.version === '2026.6.1'
    // Bitwarden 2026.6.1's introductory carousel waits forever when Electron
    // closes its background state-write message port. The login route works,
    // then its auth guard preserves the requested current-tab destination.
    if (skipBitwardenIntro) url.hash = '/login'
    if (activeTab && !activeTab.contents.isDestroyed()) track(profile, activeTab.contents, activeTab.parent, true)
    let key = `${profile}:${extension.id}:${page}`
    let window = popups.get(key)
    if (!window || window.isDestroyed()) {
      window = new BrowserWindow({ width: page === 'options' ? 800 : 420, height: 640, useContentSize: true, resizable: page === 'options', maximizable: page === 'options', fullscreenable: false, show: false, title: extension.name, webPreferences: { session, nodeIntegration: false, contextIsolation: true, sandbox: true } })
      popups.set(key, window)
      // A sign-in in this popup can be shared with copies never signed in.
      window.on('closed', () => { popups.delete(key); if (extension.name === bitwardenName) requestSignInShare() })
      window.webContents.on('before-input-event', (event, input) => {
        if (input.type !== 'keyDown' || input.key.toLowerCase() !== 'w' || (!input.meta && !input.control) || input.alt || input.shift) return
        event.preventDefault()
        window?.close()
      })
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      window.webContents.on('will-navigate', (event, target) => {
        let parsed = new URL(target)
        if (parsed.protocol !== 'chrome-extension:' || parsed.hostname !== extension.id) event.preventDefault()
      })
    }
    try {
      await window.loadURL(url.href)
      if (skipBitwardenIntro) {
        await window.webContents.executeJavaScript("chrome.storage.local.set({ global_vaultBrowserIntroCarousel_introCarouselDismissed: true })")
        url.hash = '/tabs/current'
        await window.loadURL(url.href)
      }
    } catch (error) { window.destroy(); throw error }
    if (activate) { window.show(); window.focus() } else window.showInactive()
    return { opened: extension.id }
  }
  let migrateTweetTrace = async (profile: string, accept: (settings: {apiKey?:string;endpoint?:string;log?:unknown[]}) => Promise<void>) => {
    await ready
    await pending.get(profile)
    let session = sessions.get(profile), entry = entries.find(item => item.profile === profile && item.name === 'TweetTrace' && item.enabled !== false)
    if (!session || !entry?.id) return
    let extension = session.extensions.getExtension(entry.id)
    if (!extension) return
    let window = new BrowserWindow({show:false,webPreferences:{session,nodeIntegration:false,contextIsolation:true,sandbox:true}})
    window.webContents.setAudioMuted(true)
    window.webContents.setWindowOpenHandler(() => ({action:'deny'}))
    try {
      await window.loadURL(`chrome-extension://${entry.id}/html/about.html`)
      let settings = await window.webContents.executeJavaScript('chrome.storage.local.get(["apiKey","endpoint","log"])')
      await accept(settings)
    } finally { if (!window.isDestroyed()) window.destroy() }
    await remove(profile,entry.id)
  }
  let close = () => {
    for (let popup of popups.values()) if (!popup.isDestroyed()) popup.destroy()
    popups.clear()
    for (let host of compatibility.values()) host.dispose()
    compatibility.clear()
  }
  return { migrateTweetTrace, attach, attachPrivate, list, listPrivate, load, enable, enablePrivate, disable, disablePrivate, remove, open, close, closePrivate, track, bitwardenProfiles, setShareSignIn, setToolbar, toolbar: () => toolbar }
}
