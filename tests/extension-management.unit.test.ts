import { afterEach, expect, it, vi } from 'vitest'
import type { Extension, Session } from 'electron'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createExtensions } from '../src/main/extensions'

// Each fake session holds its extensions' storage by extension ID. A window
// runs scripts against the storage of the extension page it loaded.
let storage = vi.hoisted(() => new WeakMap<object, Record<string, Record<string, unknown>>>())
vi.mock('electron', () => {
  class BrowserWindow {
    static getAllWindows = () => []
    url = ''
    destroyed = false
    webContents: Record<string, unknown>
    constructor({ webPreferences }: { webPreferences: { session: object } }) {
      this.webContents = {
        setAudioMuted: () => undefined,
        setWindowOpenHandler: () => undefined,
        executeJavaScript: async (script: string) => {
          let values = storage.get(webPreferences.session)![new URL(this.url).hostname]
          let get = async (keys: string | string[] | null) => structuredClone(keys === null ? values : Object.fromEntries([keys].flat().filter(key => key in values).map(key => [key, values[key]])))
          let set = async (items: Record<string, unknown>) => { Object.assign(values, structuredClone(items)) }
          let clear = async () => { for (let key of Object.keys(values)) delete values[key] }
          return new Function('chrome', `return ${script}`)({ storage: { local: { get, set, clear } } })
        },
      }
    }
    loadURL = async (url: string) => { this.url = url }
    isDestroyed = () => this.destroyed
    destroy = () => { this.destroyed = true }
  }
  return { BrowserWindow }
})
let workers = new Map<string, string>()
vi.mock('../src/main/bitwarden-extension', () => ({ prepareBitwardenPackage: async (_directory: string, location: string) => workers.get(location) }))
vi.mock('../src/main/extension-compatibility', () => ({ createExtensionCompatibility: () => ({ track: vi.fn() }) }))
let directories: string[] = []
afterEach(async () => { vi.restoreAllMocks(); workers.clear(); await Promise.all(directories.map(directory => fs.rm(directory, { recursive: true, force: true }))); directories = [] })
let fixture = async () => {
  let directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-extension-management-'))
  directories.push(directory)
  let location = path.join(directory, 'fixture')
  await fs.mkdir(location)
  await fs.writeFile(path.join(location, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Fixture extension', version: '1.0' }))
  return { directory, location: await fs.realpath(location) }
}
let session = () => {
  let loaded = new Map<string, Extension>()
  let extensions = {
    loadExtension: vi.fn(async (location: string) => {
      let manifest = JSON.parse(await fs.readFile(path.join(location, 'manifest.json'), 'utf8'))
      let extension = { id: 'fixture-id', path: location, name: manifest.name, version: manifest.version, manifest } as Extension
      loaded.set(extension.id, extension)
      return extension
    }),
    getExtension: (id: string) => loaded.get(id),
    getAllExtensions: () => [...loaded.values()],
    removeExtension: vi.fn((id: string) => { loaded.delete(id) })
  }
  return { extensions } as unknown as Session
}

it('persists disabled state, preserves profile isolation, and re-enables by name after restart', async () => {
  let { directory, location } = await fixture()
  let manager = createExtensions(directory, () => ({})), first = session(), second = session()
  await manager.attach('first', first); await manager.attach('second', second)
  await manager.load('first', location); await manager.load('second', location)
  await manager.disable('first', 'Fixture')
  expect(first.extensions.getAllExtensions()).toEqual([])
  expect(second.extensions.getAllExtensions()).toHaveLength(1)
  manager = createExtensions(directory, () => ({})); first = session()
  await manager.attach('first', first)
  expect(first.extensions.loadExtension).not.toHaveBeenCalled()
  expect((await manager.list('first')).extensions).toMatchObject([{ id: 'fixture-id', name: 'Fixture extension', enabled: false }])
  await manager.enable('first', 'Fixture')
  expect(first.extensions.getAllExtensions()).toHaveLength(1)
  await manager.disable('first', 'fixture-id')
  await manager.remove('first', 'fixture-id')
  expect((await manager.list('first')).extensions).toEqual([])
  expect(JSON.parse(await fs.readFile(path.join(directory, 'extensions.json'), 'utf8'))).toMatchObject([{ profile: 'second', enabled: true }])
  await expect(fs.access(location)).resolves.toBeUndefined()
})

it('restores old registries and removes a failed installation without matching an unrelated entry', async () => {
  let { directory, location } = await fixture()
  let missing = path.join(directory, 'missing')
  await fs.writeFile(path.join(directory, 'extensions.json'), JSON.stringify([{ profile: 'first', path: location }, { profile: 'first', path: missing }]))
  let manager = createExtensions(directory, () => ({})), first = session()
  await manager.attach('first', first)
  expect(first.extensions.getAllExtensions()).toHaveLength(1)
  expect((await manager.list('first')).errors).toHaveLength(1)
  await expect(manager.remove('first', 'unknown-id')).rejects.toThrow('not installed')
  expect((await manager.list('first')).extensions).toHaveLength(2)
  await manager.remove('first', missing)
  expect((await manager.list('first')).extensions).toMatchObject([{ id: 'fixture-id', enabled: true }])
})

it('rolls back failed writes and failed re-enabling', async () => {
  let { directory, location } = await fixture()
  let manager = createExtensions(directory, () => ({})), first = session()
  await manager.attach('first', first); await manager.load('first', location)
  let fail = () => vi.spyOn(fs, 'rename').mockRejectedValueOnce(new Error('write failed'))
  fail()
  await expect(manager.disable('first', 'Fixture')).rejects.toThrow('write failed')
  expect(first.extensions.getAllExtensions()).toHaveLength(1)
  expect((await manager.list('first')).extensions[0].enabled).toBe(true)
  fail()
  await expect(manager.remove('first', 'Fixture')).rejects.toThrow('write failed')
  expect((await manager.list('first')).extensions).toHaveLength(1)
  await manager.disable('first', 'Fixture')
  fail()
  await expect(manager.enable('first', 'Fixture')).rejects.toThrow('write failed')
  expect(first.extensions.getAllExtensions()).toEqual([])
  expect((await manager.list('first')).extensions[0].enabled).toBe(false)
  await fs.rm(location, { recursive: true })
  await expect(manager.enable('first', 'Fixture')).rejects.toThrow()
  expect((await manager.list('first')).extensions[0].enabled).toBe(false)
})

it('keeps details available while disabled and reports a missing manifest', async () => {
  let { directory, location } = await fixture()
  await fs.writeFile(path.join(location, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Fixture extension', version: '1.0', description: '__MSG_description__', default_locale: 'en', permissions: ['storage'], host_permissions: ['https://example.com/*'] }))
  await fs.mkdir(path.join(location, '_locales/en'), { recursive: true })
  await fs.writeFile(path.join(location, '_locales/en/messages.json'), JSON.stringify({ description: { message: 'Localized description' } }))
  let manager = createExtensions(directory, () => ({}))
  await manager.attach('first', session()); await manager.load('first', location)
  expect((await manager.list('first')).extensions[0]).toMatchObject({ permissions: ['storage'], hostPermissions: ['https://example.com/*'] })
  await manager.disable('first', 'Fixture')
  expect((await manager.list('first')).extensions[0]).toMatchObject({ enabled: false, description: 'Localized description', manifestVersion: 3, permissions: ['storage'], hostPermissions: ['https://example.com/*'], manifestAvailable: true })
  await fs.rm(location, { recursive: true })
  expect((await manager.list('first')).extensions[0]).toMatchObject({ name: 'Fixture extension', version: '1.0', manifestAvailable: false })
})

it('reloads an extension once after bmux changes its worker', async () => {
  let { directory, location } = await fixture()
  let start = async () => {
    let browser = session(), manager = createExtensions(directory, () => ({}))
    await manager.attach('first', browser)
    return { browser, manager }
  }
  let stored = async () => JSON.parse(await fs.readFile(path.join(directory, 'extensions.json'), 'utf8'))[0].worker
  workers.set(location, 'old')
  let { browser, manager } = await start()
  await manager.load('first', location)
  expect(browser.extensions.removeExtension).not.toHaveBeenCalled()
  expect(await stored()).toBe('old')
  workers.set(location, 'new')
  browser = (await start()).browser
  expect(browser.extensions.removeExtension).toHaveBeenCalledTimes(1)
  expect(browser.extensions.loadExtension).toHaveBeenCalledTimes(2)
  expect(browser.extensions.getAllExtensions()).toHaveLength(1)
  await expect.poll(stored).toBe('new')
  browser = (await start()).browser
  expect(browser.extensions.removeExtension).not.toHaveBeenCalled()
})

let bitwarden = async (directory: string, version: string) => {
  let location = path.join(directory, `bitwarden-${version}`)
  await fs.mkdir(location)
  await fs.writeFile(path.join(location, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Bitwarden Password Manager', version }))
  await fs.writeFile(path.join(location, 'sidepanel-disabled.html'), '')
  return fs.realpath(location)
}
let saved = (value: unknown) => ({ __json__: true, value: JSON.stringify(value) })
let signedIn = (user: string, lastSync: string) => ({
  stateVersion: 70,
  global_applicationId_appId: saved(`app-${user}`),
  global_account_accounts: saved({ [user]: { email: `${user}@example.test` } }),
  global_account_activeAccountId: saved(user),
  [`user_${user}_token_accessToken`]: saved(`token-${user}`),
  [`user_${user}_sync_lastSync`]: saved(lastSync),
})

it('copies the latest Bitwarden sign-in only into copies that have never been signed in', async () => {
  let { directory } = await fixture()
  let stable = await bitwarden(directory, '2026.6.1'), preview = await bitwarden(directory, '2026.10.0')
  let profiles: Record<string, { path: string; values: Record<string, unknown> }> = {
    older: { path: stable, values: signedIn('older', '2026-12-01T00:00:00.000Z') },
    latest: { path: stable, values: { ...signedIn('latest', '2026-12-15T00:00:00.000Z'), session_user_latest_ciphersMemory_decryptedCiphers: 'encrypted with the running session key' } },
    // Becomes ready after the share has started waiting for it.
    fresh: { path: stable, values: { global_applicationId_appId: 'fresh-app' } },
    signedOut: { path: stable, values: { stateVersion: 70, global_account_accounts: saved({}) } },
    otherVersion: { path: preview, values: { stateVersion: 71 } },
  }
  await fs.writeFile(path.join(directory, 'extensions.json'), JSON.stringify(Object.entries(profiles).map(([profile, { path }]) => ({ profile, path }))))
  let manager = createExtensions(directory, () => ({}))
  let sessions = Object.fromEntries(Object.entries(profiles).map(([profile, { values }]) => {
    let browser = session()
    storage.set(browser, { 'fixture-id': structuredClone(values) })
    return [profile, browser]
  }))
  let values = (profile: string) => storage.get(sessions[profile])!['fixture-id']
  for (let profile of Object.keys(profiles)) await manager.attach(profile, sessions[profile])
  setTimeout(() => { values('fresh').stateVersion = 70 }, 300)
  await vi.waitFor(() => {
    expect(sessions.fresh.extensions.loadExtension).toHaveBeenCalledTimes(2)
    expect(sessions.fresh.extensions.getAllExtensions()).toHaveLength(1)
  }, { timeout: 5000 })

  let shared = Object.fromEntries(Object.entries(profiles.latest.values).filter(([key]) => !key.startsWith('session_')))
  expect(values('fresh')).toEqual(shared)
  expect(sessions.fresh.extensions.removeExtension).toHaveBeenCalledTimes(1)
  for (let profile of ['older', 'latest', 'signedOut', 'otherVersion']) {
    expect(values(profile)).toEqual(profiles[profile].values)
    expect(sessions[profile].extensions.removeExtension).not.toHaveBeenCalled()
  }
  expect((await manager.list('fresh')).extensions).toMatchObject([{ shareSignIn: true }])
})

it('turns sign-in sharing off for all profiles and signs out of the chosen ones', async () => {
  let { directory } = await fixture()
  let location = await bitwarden(directory, '2026.6.1')
  let registry = async () => JSON.parse(await fs.readFile(path.join(directory, 'extensions.json'), 'utf8')) as { profile: string; shareSignIn?: boolean }[]
  let entry = (profile: string) => ({ profile, path: location, id: 'fixture-id', name: 'Bitwarden Password Manager', version: '2026.6.1' })
  await fs.writeFile(path.join(directory, 'extensions.json'), JSON.stringify(['main', 'work', 'closed', 'closedKept'].map(entry)))
  // Profiles that have not started keep their Bitwarden data only on disk.
  let data = (profile: string) => path.join(directory, 'Partitions', profile, 'Local Extension Settings', 'fixture-id')
  for (let profile of ['closed', 'closedKept']) { await fs.mkdir(data(profile), { recursive: true }); await fs.writeFile(path.join(data(profile), 'CURRENT'), '') }
  let manager = createExtensions(directory, () => ({}))
  let account = signedIn('user', '2026-12-15T00:00:00.000Z')
  let sessions = { main: session(), work: session(), added: session() }
  storage.set(sessions.main, { 'fixture-id': structuredClone(account) })
  storage.set(sessions.work, { 'fixture-id': { stateVersion: 70 } })
  storage.set(sessions.added, { 'fixture-id': { stateVersion: 70 } })
  let values = (profile: keyof typeof sessions) => storage.get(sessions[profile])!['fixture-id']
  await manager.attach('main', sessions.main); await manager.attach('work', sessions.work); await manager.attach('added', sessions.added)
  await vi.waitFor(() => expect(values('work')).toEqual(account))
  expect(await manager.bitwardenProfiles()).toEqual(['main', 'work', 'closed', 'closedKept'])

  await expect(manager.setShareSignIn(true, ['work'])).rejects.toThrow('Turn off sign-in sharing')
  expect(await manager.setShareSignIn(false, ['work', 'closed'])).toEqual({ shareSignIn: false, failed: [] })
  expect(values('work')).toEqual({})
  expect(sessions.work.extensions.getAllExtensions()).toHaveLength(1)
  expect(values('main')).toEqual(account)
  expect(sessions.main.extensions.removeExtension).not.toHaveBeenCalled()
  await expect(fs.access(data('closed'))).rejects.toThrow()
  await fs.access(data('closedKept'))
  values('work').stateVersion = 70
  await manager.load('added', location)
  for (let profile of ['main', 'work', 'added']) expect((await manager.list(profile)).extensions).toMatchObject([{ shareSignIn: false }])
  expect((await registry()).map(entry => entry.shareSignIn)).toEqual([false, false, false, false, false])
  expect(values('added')).toEqual({ stateVersion: 70 })

  await manager.setShareSignIn(true)
  await vi.waitFor(() => { expect(values('work')).toEqual(account); expect(values('added')).toEqual(account) })
  expect((await registry()).some(entry => 'shareSignIn' in entry)).toBe(false)
})

it('offers the sign-in setting only for Bitwarden', async () => {
  let { directory, location } = await fixture()
  let manager = createExtensions(directory, () => ({}))
  await manager.attach('first', session()); await manager.load('first', location)
  expect((await manager.list('first')).extensions[0]).not.toHaveProperty('shareSignIn')
  await expect(manager.setShareSignIn(false)).rejects.toThrow('Bitwarden is not installed')
})
