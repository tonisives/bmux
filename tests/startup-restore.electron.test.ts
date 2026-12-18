import { test, expect, _electron as electron } from '@playwright/test'
import type { ElectronApplication } from '@playwright/test'
import type { ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { parseDocument } from 'yaml'
import { defaultConfigText } from '../src/main/config'
import { initialModel, newWindow, walkPanes } from '../src/main/model'
import { writeModel } from '../src/main/store'
import { closeTestApplication } from './electron-fixture'

let fixture = async (lazyRestore = true) => {
  let directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-startup-restore-'))
  let requests = new Map<string, number>(), cookies = new Map<string, string>()
  let server = http.createServer((request, response) => {
    let pathname = new URL(request.url!, 'http://fixture').pathname
    requests.set(pathname, (requests.get(pathname) ?? 0) + 1)
    cookies.set(pathname, request.headers.cookie ?? '')
    response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' })
    let html = '<!doctype html><title>Restore fixture</title><h1>Restored fixture</h1>'
    if (pathname === '/slow') response.write(html)
    else response.end(html)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  // A public-shaped hostname exercises safety checks; Chromium maps it only to this fixture.
  let url = `http://restore.bmux.org:${(server.address() as net.AddressInfo).port}`
  let model = initialModel(), session = model.sessions[0], bot = model.profiles[1]
  model.profiles.push({ id: 'profile_guard', name: 'guard', background: true })
  session.windows[0].panes[0].url = `${url}/ordinary`
  let add = (name: string, profile = bot.id, keepAlive = false) => {
    let window = newWindow(name, profile, false, model)
    session.windows.push(window)
    window.panes[0].url = `${url}/${name}`
    window.panes[0].keepAlive = keepAlive
    return { window, pane: window.panes[0] }
  }
  let first = add('first'), sibling = add('sibling'), kept = add('kept', bot.id, true), guard = add('guard', 'profile_guard')
  writeModel(directory, model)
  let configuration = parseDocument(defaultConfigText())
  configuration.setIn(['memory', 'lazyRestore'], lazyRestore)
  configuration.set('browser', { autoUpdateFilters: false })
  await fs.writeFile(path.join(directory, 'config.yaml'), configuration.toString())
  let application: ElectronApplication | undefined, child: ChildProcess | undefined
  let socket = path.join('/tmp', `bmux-${process.getuid?.() ?? 'user'}`, `${createHash('sha256').update(directory).digest('hex').slice(0, 16)}.sock`)
  // Address only the disposable application's socket; the CLI's auto-start fallback is unnecessary.
  let rpc = (method: string, args: Record<string, unknown> = {}): Promise<any> => new Promise((resolve, reject) => {
    let connection = net.createConnection(socket), response = ''
    connection.setEncoding('utf8'); connection.setTimeout(10000)
    connection.on('connect', () => connection.write(JSON.stringify({ method, args: { agentId: 'test-agent', ...args } }) + '\n'))
    connection.on('data', chunk => { response += chunk })
    connection.on('timeout', () => connection.destroy(new Error('Fixture control socket timed out')))
    connection.on('error', reject)
    connection.on('end', () => {
      try {
        let value = JSON.parse(response)
        if (!value.ok) throw new Error(value.error)
        resolve(value.result)
      } catch (error) { reject(error) }
    })
  })
  let launch = async (optIn?: string, background = true, idleProfile = '', autostart = false) => {
    application = await electron.launch({ args: [process.cwd(), ...(background ? ['--background'] : []), '--host-resolver-rules=MAP restore.bmux.org 127.0.0.1', '--no-proxy-server'], env: { ...process.env, BMUX_DATA_DIR: directory, BMUX_CONFIG: path.join(directory, 'config.yaml'), BMUX_BACKGROUND: background ? '1' : '0', BROWMUX_BACKGROUND: '0', BMUX_AUTOSTART: autostart ? '1' : '0', BMUX_LAZY_RESTORE_BACKGROUND: optIn ?? '', BMUX_UNLOAD_IDLE_AUTOMATION_PROFILE: idleProfile, BMUX_REMOTE_CONFIG: '', BMUX_REQUIRED_PROXY: '' } })
    child = application.process()
    await expect.poll(() => rpc('diagnostics').then(value => value.pid).catch(() => null), { timeout: 20000 }).toBe(child.pid)
    let state = await rpc('state')
    expect(state.configError).toBeNull()
    expect(state.memory.lazyRestore).toBe(lazyRestore)
    return application
  }
  let stop = async () => {
    await closeTestApplication(application, child)
    application = undefined; child = undefined
  }
  let cleanup = async () => {
    try { await stop() } finally {
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  }
  let contents = async (paneId: string) => (await rpc('memory')).current.panes.find((pane: { paneId: string }) => pane.paneId === paneId).webContentsId
  return { directory, url, model, bot, first, sibling, kept, guard, requests, cookies, launch, stop, cleanup, rpc, contents }
}

test('idle automation profile releases a stalled background renderer and preserves its cookies', async () => {
  let f = await fixture()
  try {
    let application = await f.launch(undefined, true, f.bot.name)
    await expect.poll(() => f.requests.get('/first') ?? 0).toBe(1)
    await expect.poll(() => f.requests.get('/guard') ?? 0).toBe(1)
    await application.evaluate(async ({ session }, { profile, url }) => {
      let browser = session.fromPartition(`persist:${profile}`)
      await browser.cookies.set({ url, name: 'fixture', value: 'retained' })
    }, { profile: f.bot.id, url: f.url })
    let tab = f.first.pane.id
    await f.rpc('navigate', { tab, url: `${f.url}/slow`, waitUntil: 'none' })
    await expect.poll(() => f.requests.get('/slow') ?? 0).toBe(1)
    let runtimeState = async () => (await f.rpc('list-panes', { window: f.first.window.id }))[0].runtimeState
    await expect.poll(runtimeState).toBe('loading')
    await application.evaluate(() => { let now = Date.now; Date.now = () => now() + 6 * 60_000 })
    await expect.poll(runtimeState, { timeout: 35000 }).toBe('unloaded')
    expect(await f.contents(f.guard.pane.id)).not.toBeNull()
    expect(await f.contents(f.kept.pane.id)).not.toBeNull()
    expect((await f.rpc('state')).model.clients).toEqual([])
    await f.rpc('navigate', { tab, url: `${f.url}/reopened`, waitUntil: 'none' })
    await expect.poll(() => f.cookies.get('/reopened')).toBe('fixture=retained')
    expect(await f.contents(tab)).not.toBeNull()
  } finally { await f.cleanup() }
})

test('agent idle setting unloads agent pages in every background profile and wakes them on use', async () => {
  let f = await fixture()
  try {
    let application = await f.launch()
    for (let target of [f.first, f.sibling, f.kept, f.guard]) await expect.poll(() => f.requests.get(new URL(target.pane.url).pathname) ?? 0).toBe(1)
    let cli = async (...args: string[]) => JSON.parse((await promisify(execFile)(process.execPath, [path.resolve('bin/bmux.mjs'), ...args], { env: { ...process.env, BMUX_DATA_DIR: f.directory, BMUX_AGENT_ID: 'test-agent' }, timeout: 15000 })).stdout).result
    expect(await cli('settings', 'agent-idle-unload', '10')).toEqual({ minutes: 10 })
    await expect.poll(async () => (await f.rpc('state')).memory.agentIdleUnloadMinutes).toBe(10)
    await expect(cli('settings', 'agent-idle-unload', 'soon')).rejects.toThrow()
    expect(await cli('settings', 'agent-idle-unload')).toEqual({ minutes: 10 })
    for (let target of [f.first, f.guard, f.kept]) await f.rpc('navigate', { tab: target.pane.id, url: `${f.url}/used` })
    let runtimeState = async (target: typeof f.first) => (await f.rpc('list-panes', { window: target.window.id }))[0].runtimeState
    await application.evaluate(() => { let now = Date.now; Date.now = () => now() + 11 * 60_000 })
    await expect.poll(() => runtimeState(f.first), { timeout: 35000 }).toBe('unloaded')
    await expect.poll(() => runtimeState(f.guard), { timeout: 35000 }).toBe('unloaded')
    // No agent used the sibling, and the kept pane opts out.
    expect(await f.contents(f.sibling.pane.id)).not.toBeNull()
    expect(await f.contents(f.kept.pane.id)).not.toBeNull()
    expect((await f.rpc('dom', { tab: f.first.pane.id })).content).toContain('Restored fixture')
    expect(await f.contents(f.guard.pane.id)).toBeNull()
  } finally { await f.cleanup() }
})

test('headless background restore opt-in preserves state and wakes only addressed panes through guards', async () => {
  let f = await fixture()
  try {
    // Establish real persistent Chromium cookies before the opt-in cold start.
    let application = await f.launch()
    await expect.poll(() => f.requests.get('/first') ?? 0).toBe(1)
    await expect.poll(() => f.requests.get('/sibling') ?? 0).toBe(1)
    await expect.poll(() => f.requests.get('/kept') ?? 0).toBe(1)
    await expect.poll(() => f.requests.get('/guard') ?? 0).toBe(1)
    expect(await f.contents(f.model.sessions[0].windows[0].panes[0].id)).toBeNull()
    await application.evaluate(async ({ session }, { profile, url }) => {
      let browser = session.fromPartition(`persist:${profile}`)
      await browser.cookies.set({ url, name: 'restore', value: 'persisted', expirationDate: Date.now() / 1000 + 3600 })
      await browser.cookies.flushStore()
    }, { profile: f.bot.id, url: f.url })
    await f.stop()
    f.requests.clear(); f.cookies.clear()
    let now = Date.now()
    let safety = { [JSON.stringify(['profile_guard', 'restore.bmux.org'])]: { profileId: 'profile_guard', siteHost: 'restore.bmux.org', startedAt: now - 10000, lastUsed: now - 10000, warning: 'challenge', warningHost: 'restore.bmux.org', warningAt: now - 5000, actors: [{ paneId: f.guard.pane.id, agentId: 'test-agent', hosts: ['restore.bmux.org'] }] } }
    let ledger = JSON.stringify({ [`fixture:${f.bot.id}`]: [{ kind: 'run', at: now - 60000 }] })
    let safetyFile = path.join(f.directory, 'automation-safety.json'), ledgerFile = path.join(f.directory, 'automation-ledger.json')
    await fs.writeFile(safetyFile, JSON.stringify(safety))
    await fs.writeFile(ledgerFile, ledger)
    let preview = { image: 'data:image/jpeg;base64,/9j/2Q==', capturedAt: now, windowId: f.first.window.id, profileId: f.bot.id }
    await fs.mkdir(path.join(f.directory, 'previews'), { recursive: true })
    let previewFile = path.join(f.directory, 'previews', `${encodeURIComponent(f.first.pane.id)}.json`)
    await fs.writeFile(previewFile, JSON.stringify(preview))

    await f.launch('1')
    let state = await f.rpc('state')
    expect(state.configError).toBeNull()
    expect(state.model.clients).toEqual([])
    expect(walkPanes(state.model).map(({ session, window, pane }) => [session.id, window.id, pane.id, pane.profileId])).toEqual(walkPanes(f.model).map(({ session, window, pane }) => [session.id, window.id, pane.id, pane.profileId]))
    expect(state.model.profiles.map((profile: { id: string }) => profile.id)).toEqual(f.model.profiles.map(profile => profile.id))
    expect(state.snapshots[f.first.pane.id]).toEqual({ image: preview.image, capturedAt: now })
    expect(JSON.parse(await fs.readFile(previewFile, 'utf8'))).toEqual(preview)
    expect(await fs.readFile(safetyFile, 'utf8')).toBe(JSON.stringify(safety))
    expect(await fs.readFile(ledgerFile, 'utf8')).toBe(ledger)
    await expect.poll(() => f.requests.get('/kept') ?? 0).toBe(1)
    expect(await f.contents(f.kept.pane.id)).not.toBeNull()
    for (let target of [f.first, f.sibling, f.guard]) {
      expect(await f.contents(target.pane.id)).toBeNull()
      expect(f.requests.get(new URL(target.pane.url).pathname) ?? 0).toBe(0)
    }

    expect((await f.rpc('dom', { tab: f.first.pane.id })).content).toContain('Restored fixture')
    expect(await f.rpc('eval', { tab: f.first.pane.id, expression: 'document.cookie' })).toBe('restore=persisted')
    expect(f.cookies.get('/first')).toBe('restore=persisted')
    expect(await f.contents(f.first.pane.id)).not.toBeNull()
    expect(await f.contents(f.sibling.pane.id)).toBeNull()
    expect(f.requests.get('/first')).toBe(1)
    expect(f.requests.get('/sibling') ?? 0).toBe(0)
    // Existing safety inspection can restore the guarded page, but its requested code must not run.
    await expect(f.rpc('eval', { tab: f.guard.pane.id, expression: 'fetch("/forbidden")' })).rejects.toThrow('Automation paused: challenge on restore.bmux.org')
    expect(f.requests.get('/forbidden') ?? 0).toBe(0)
    expect(f.cookies.get('/guard')).toBe('')
    expect(JSON.parse(await fs.readFile(safetyFile, 'utf8'))[JSON.stringify(['profile_guard', 'restore.bmux.org'])]).toEqual({ ...Object.values(safety)[0], activeMs: 0 })
    expect(await fs.readFile(ledgerFile, 'utf8')).toBe(ledger)
    expect((await f.rpc('state')).model.clients).toEqual([])
  } finally { await f.cleanup() }
})

for (let scenario of [
  { name: 'legacy headless default', optIn: undefined, lazyRestore: true, ordinaryLive: false },
  { name: 'non-opt-in value', optIn: 'true', lazyRestore: true, ordinaryLive: false },
  { name: 'lazyRestore=false', optIn: '1', lazyRestore: false, ordinaryLive: true },
]) test(`background startup restore retains ${scenario.name}`, async () => {
  let f = await fixture(scenario.lazyRestore)
  try {
    await f.launch(scenario.optIn)
    for (let target of [f.first, f.sibling, f.kept, f.guard]) {
      await expect.poll(() => f.requests.get(new URL(target.pane.url).pathname) ?? 0).toBe(1)
      expect(await f.contents(target.pane.id)).not.toBeNull()
    }
    let ordinary = f.model.sessions[0].windows[0].panes[0]
    if (scenario.ordinaryLive) await expect.poll(() => f.requests.get('/ordinary') ?? 0).toBe(1)
    expect((await f.contents(ordinary.id)) !== null).toBe(scenario.ordinaryLive)
  } finally { await f.cleanup() }
})

for (let scenario of [
  { name: 'foreground launch', background: false },
  { name: 'desktop autostart', background: true },
]) test(`${scenario.name} loads only visible panes`, async () => {
  let f = await fixture()
  try {
    await f.launch(undefined, scenario.background, '', scenario.background)
    if (!scenario.background) await expect.poll(() => f.requests.get('/ordinary') ?? 0).toBe(1)
    // Opening one hidden pane must not load the rest.
    expect((await f.rpc('dom', { tab: f.kept.pane.id })).content).toContain('Restored fixture')
    expect(f.requests.get('/kept')).toBe(1)
    for (let target of [f.first, f.sibling, f.guard]) {
      expect(await f.contents(target.pane.id)).toBeNull()
      expect(f.requests.get(new URL(target.pane.url).pathname) ?? 0).toBe(0)
    }
    expect((await f.contents(f.model.sessions[0].windows[0].panes[0].id)) !== null).toBe(!scenario.background)
  } finally { await f.cleanup() }
})


test('Quit blocks background relaunches until the app is opened again', async () => {
  test.setTimeout(90000)
  let directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-quit-policy-'))
  let application: Awaited<ReturnType<typeof electron.launch>> | undefined
  let env: Record<string, string> = { ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)), BMUX_AGENT_ID: 'test-agent', BMUX_DATA_DIR: directory, BMUX_CONFIG: path.join(directory, 'config.yaml'), BMUX_BACKGROUND: '0' }
  delete env.ELECTRON_RUN_AS_NODE
  let cli = async (...args: string[]) => promisify(execFile)(process.execPath, [path.resolve('bin/bmux.mjs'), ...args], { env, timeout: 15000 })
  let launch = async () => {
    application = await electron.launch({ args: ['.'], env })
    let pid = application.process().pid
    await expect(async () => expect(JSON.parse((await cli('diagnostics', '--no-start')).stdout).result.pid).toBe(pid)).toPass({ timeout: 15000 })
  }
  try {
    await fs.writeFile(env.BMUX_CONFIG, 'keyboard: {}\nbrowser:\n  adblock: false\n  autoUpdateFilters: false\n')
    await launch()
    let exited = new Promise(resolve => application!.process().once('exit', resolve))
    // The native Quit menu and Cmd-Q both emit before-quit.
    await application!.evaluate(({ app }) => { setTimeout(() => app.quit(), 0) })
    await exited
    application = undefined
    expect(await fs.stat(path.join(directory, 'autostart-paused')).then(() => true)).toBe(true)
    await expect(cli('list-sessions')).rejects.toMatchObject({ stderr: expect.stringContaining('bmux was quit') })
    let executable = createRequire(import.meta.url)('electron') as string
    await promisify(execFile)(executable, ['.', '--background'], { env: { ...env, BMUX_AUTOSTART: '1' }, timeout: 15000 })
    await expect(cli('diagnostics', '--no-start')).rejects.toMatchObject({ stderr: expect.stringContaining('BMUX is not running') })
    await launch()
    expect(await fs.stat(path.join(directory, 'autostart-paused')).then(() => true, () => false)).toBe(false)
    expect(JSON.parse((await cli('list-sessions')).stdout).ok).toBe(true)
  } finally {
    await closeTestApplication(application)
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
