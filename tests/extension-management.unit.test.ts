import { afterEach, expect, it, vi } from 'vitest'
import type { Extension, Session } from 'electron'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createExtensions } from '../src/main/extensions'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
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
