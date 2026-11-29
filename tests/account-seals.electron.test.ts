import { createHash } from 'node:crypto'
import { test, expect, _electron as electron } from '@playwright/test'
import { build } from 'vite'
import { externalizeDepsPlugin } from 'electron-vite'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { pageVimPlugin } from '../page-vim-build'
import { closeTestApplication } from './electron-fixture'

test('account seal preserves identity across idle unload, scheduled wakeup, and relaunch', async ({}, info) => {
  let directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-account-seal-electron-')), output = path.join(directory, 'build')
  await fs.mkdir(output); await fs.writeFile(path.join(output, 'package.json'), '{"type":"module"}')
  await fs.symlink(path.join(process.cwd(), 'node_modules'), path.join(output, 'node_modules'))
  for (let name of ['preload','renderer','native']) await fs.symlink(path.join(process.cwd(), 'out', name), path.join(output, name))
  await fs.symlink(path.join(process.cwd(), 'bin'), path.join(output, 'bin'))
  await build({ configFile: false, logLevel: 'error', plugins: [externalizeDepsPlugin(), pageVimPlugin()], build: { ssr: true, emptyOutDir: false, outDir: path.join(output, 'main'), rollupOptions: { input: 'tests/fixtures/remote-layout-main.ts', output: { format: 'es', entryFileNames: 'main.js' } } } })
  let headers: string[] = []
  let server = http.createServer((request, response) => { headers.push(request.headers['user-agent'] ?? ''); response.setHeader('Content-Type','text/html'); response.end('<!doctype html><title>Account seal fixture</title><h1 onclick="document.body.dataset.clicked=Number(document.body.dataset.clicked||0)+1">Account seal fixture</h1>') })
  await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve))
  let url = `http://www.tiktok.com:${(server.address() as {port:number}).port}/`, data = path.join(directory,'profile')
  let plugin = path.join(data, 'plugins', 'fixture'), marker = path.join(data, 'job-starts')
  await fs.mkdir(plugin, { recursive: true }); await fs.writeFile(path.join(data,'config.yaml'), JSON.stringify({ keyboard: {}, browser: { autoUpdateFilters: false }, plugins: { 'bmux.tiktok': { enabled: true } } }))
  await fs.writeFile(path.join(plugin, 'plugin.yaml'), JSON.stringify({ schema_version: 1, id: 'bmux.tiktok', name: 'Local account job fixture', version: '1', category: 'Social Media', actions: [{ id: 'publish-post', title: 'Publish fixture', command: [process.execPath, './run.mjs'], capabilities: ['browser.read','browser.write'], parameters: [{ name: 'hold', title: 'Hold', kind: 'boolean' }], timeout_seconds: 60 }] }))
  await fs.writeFile(path.join(plugin, 'run.mjs'), `
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
let host = (method, args = {}) => {
  let response = JSON.parse(execFileSync(process.env.BMUX_CLI, ['plugin', 'host', method, '--stdin'], { input: JSON.stringify(args), encoding: 'utf8', timeout: 10000 }))
  if (!response.ok) throw new Error(response.error)
  return response.result
}
let { parameters } = host('context')
if (parameters.hold) host('click', { selector: 'h1' })
else if (host('eval', { expression: 'document.title + "|" + document.cookie' }) !== 'Account seal fixture|login=fixture') throw new Error('Missing fixture login')
fs.appendFileSync(${JSON.stringify(marker)}, 'started' + String.fromCharCode(10))
if (parameters.hold) await new Promise(resolve => setTimeout(resolve, 30000))
`)
  // The social hostname resolves only to this disposable local fixture server.
  let launch = (unloadIdle = false, storagePrompt = false) => electron.launch({ args: ['--no-proxy-server','--host-resolver-rules=MAP www.tiktok.com 127.0.0.1',path.join(output,'main/main.js')], env: { ...process.env, BMUX_DATA_DIR:data, BMUX_CONFIG:path.join(data,'config.yaml'), BMUX_UNLOAD_IDLE_ACCOUNT_PAGES: unloadIdle ? '1' : '0', BMUX_TEST_STORAGE_PROMPT: storagePrompt ? '1' : '0' } })
  let application = await launch(), stderr = ''
  let track = () => application.process().stderr?.on('data', value => { stderr += value.toString() })
  track()
  try {
    await expect.poll(() => application.context().pages().some(page => page.url().endsWith('/renderer/index.html'))).toBe(true)
    let chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
    let rpc = (method: string, args: Record<string,unknown> = {}) => chrome.evaluate(({method,args}) => (window as any).bmux.command({method,args}), {method,args})
    expect((await chrome.evaluate(() => (window as any).bmux.state())).configError).toBeNull()
    await expect.poll(async () => (await rpc('plugin.list', {})).find((plugin: any) => plugin.id === 'bmux.tiktok')?.enabled).toBe(true)
    let state = await chrome.evaluate(() => (window as any).bmux.state()), client = state.model.clients.find((item: any) => item.id === state.clientId)
    await rpc('navigate',{pane:client.paneId,url})
    await expect.poll(() => application.context().pages().some(page => page.url()===url)).toBe(true)
    await expect(application.context().pages().find(page => page.url()===url)!.getByRole('heading')).toHaveText('Account seal fixture')
    await rpc('lock-window',{window:client.windowId}); await rpc('lock-viewport',{window:client.windowId,width:1200,height:800})
    let receipt = await application.evaluate(async (_electron, settingsHash) => {
      let runtime = (globalThis as any).remoteLayoutRuntime, session = runtime.model.sessions[0], window = session.windows[0], pane = window.panes[0]
      let identity = {sessionId:session.id,windowId:window.id,paneId:pane.id,profileId:pane.profileId,connectionId:pane.connectionId??pane.profileId,viewport:window.lockedViewports[pane.id],locked:true,network:'direct',settingsHash}
      return runtime.accounts.seal('10000000-0000-4000-8000-000000000001',identity)
    }, createHash('sha256').update(JSON.stringify({device:null,proxy:null})).digest('hex'))
    expect(receipt.headersHash).toMatch(/^[a-f0-9]{64}$/)
    for (let [method,args] of [['unlock-window',{window:client.windowId}],['unlock-viewport',{window:client.windowId}],['lock-viewport',{window:client.windowId,width:800,height:600}],['pane.proxy.set',{pane:client.paneId,profile:client.profileId}],['kill-window',{window:client.windowId,confirm:true}],['cdp',{pane:client.paneId,method:'Network.setExtraHTTPHeaders',params:{headers:{'User-Agent':'changed'}}}]] as const) await expect(rpc(method,args)).rejects.toThrow('ACCOUNT_IDENTITY_SEALED')
    let page = application.context().pages().find(page => page.url()===url)!
    await expect.poll(() => page.evaluate(() => ({width:innerWidth,height:innerHeight}))).toEqual({width:1200,height:800})
    let userAgent = await page.evaluate(() => navigator.userAgent)
    await expect(rpc('navigate',{pane:client.paneId,url})).rejects.toThrow('ACCOUNT_CONTROL_REQUIRED')
    await application.evaluate(async (_electron, {session,pane}) => {
      let runtime = (globalThis as any).remoteLayoutRuntime
      let lease = runtime.remote.acquire(session,'fixture-owner',false)
      try { runtime.remote.acquire(session,'competing-owner',true); throw new Error('A competing controller acquired the sealed session') } catch (error) { if ((error as Error).message !== 'CONTROL_HELD') throw error }
      await runtime.remote.command('fixture-owner',lease.generation,{method:'click',args:{pane,selector:'h1'}})
      runtime.remote.release(session,'fixture-owner')
    }, {session:client.sessionId,pane:client.paneId,url})
    await expect.poll(() => page.evaluate(() => document.body.dataset.clicked)).toBe('1')
    let job = await application.evaluate(async (_electron, pane) => {
      let runtime = (globalThis as any).remoteLayoutRuntime, seal = runtime.model.accountSeals[pane]
      let job = { id: '30000000-0000-4000-8000-000000000001', account: seal.account, identity: seal.identity, action: 'bmux.tiktok/publish-post', inputs: { hold: true }, deadline: Date.now() + 60000 }
      await runtime.accounts.jobs.accept(job, () => true); await runtime.accounts.jobs.accept(job, () => true)
      try { runtime.remote.acquire(seal.identity.sessionId, 'competing-owner', true); throw new Error('Competing controller acquired job lease') } catch (error) { if ((error as Error).message !== 'CONTROL_HELD') throw error }
      return job
    }, client.paneId)
    await expect.poll(async () => (await fs.readFile(marker, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).length).toBe(1)
    await expect.poll(() => page.evaluate(() => document.body.dataset.clicked)).toBe('2')
    await application.evaluate(async (_electron, id) => (globalThis as any).remoteLayoutRuntime.accounts.jobs.cancel(id), job.id)
    expect((await fs.readFile(marker, 'utf8')).trim().split('\n')).toHaveLength(1)

    await closeTestApplication(application); await info.attach('sealed-state',{body:await fs.readFile(path.join(data,'state.json')),contentType:'application/json'}); application = await launch(true); track()
    await expect.poll(() => application.context().pages().some(page => page.url()===url),{timeout:15000}).toBe(true)
    page = application.context().pages().find(page => page.url()===url)!
    await expect.poll(() => page.evaluate(() => ({width:innerWidth,height:innerHeight,userAgent:navigator.userAgent}))).toEqual({width:1200,height:800,userAgent})
    expect(headers.length).toBeGreaterThan(1); expect(new Set(headers)).toEqual(new Set([userAgent]))
    expect(await application.evaluate(() => Object.keys((globalThis as any).remoteLayoutRuntime.model.accountSeals).length)).toBe(1)
    expect(await application.evaluate(async (_electron, job) => (await (globalThis as any).remoteLayoutRuntime.accounts.jobs.accept(job, () => true)).status, job)).toBe('cancelled')
    expect((await fs.readFile(marker, 'utf8')).trim().split('\n')).toHaveLength(1)

    chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
    let runJob = async (id: string) => {
      await application.evaluate(async (_electron, job) => {
        let runtime = (globalThis as any).remoteLayoutRuntime
        await runtime.accounts.jobs.accept({ ...job, deadline: Date.now() + 60000 }, () => true)
      }, { ...job, id, inputs: { hold: false } })
      await expect.poll(() => application.evaluate(async (_electron, id) => {
        let runtime = (globalThis as any).remoteLayoutRuntime
        return (await runtime.accounts.jobs.receipts()).find((receipt: { id: string }) => receipt.id === id)?.status
      }, id), { timeout: 15000 }).toBe('succeeded')
    }
    let memoryPane = async (paneId: string) => (await rpc('memory')).current.panes.find((item: { paneId: string }) => item.paneId === paneId)
    await page.evaluate(() => { document.cookie = 'login=fixture; Path=/; Max-Age=3600' })
    await runJob('30000000-0000-4000-8000-000000000002')
    let foregroundUrl = new URL('/foreground', url).href
    let selectionWindow = await rpc('new-window', { session: client.sessionId, url: foregroundUrl })
    let selectionPane = selectionWindow.panes[0].id
    await rpc('select-window', { client: client.id, window: selectionWindow.id })
    await expect.poll(async () => (await memoryPane(selectionPane)).visible).toBe(true)
    await expect.poll(async () => (await memoryPane(client.paneId)).visible).toBe(false)
    let live = (await memoryPane(client.paneId)).webContentsId
    expect(live).not.toBeNull()

    let expireIdle = () => application.evaluate(() => {
      let now = Date.now
      Date.now = () => now() + 6 * 60_000
      ;(globalThis as any).restoreClock = () => { Date.now = now }
    })
    await expireIdle()
    await rpc('settings.set', { key: 'memory.maxLoadedBackgroundPages', value: 8 })
    await expect.poll(async () => (await memoryPane(client.paneId)).webContentsId, { timeout: 35000 }).toBeNull()
    await expect.poll(() => page.isClosed()).toBe(true)
    expect((await rpc('list-panes', { window: client.windowId }))[0]).toMatchObject({ id: client.paneId, profileId: job.identity.profileId, runtimeState: 'unloaded' })

    await application.evaluate(() => (globalThis as any).restoreClock())
    await runJob('30000000-0000-4000-8000-000000000003')
    let restored = application.context().pages().find(page => page.url() === url)!
    expect(await restored.evaluate(() => document.cookie)).toBe('login=fixture')
    expect((await memoryPane(client.paneId)).webContentsId).not.toBe(live)
    expect((await memoryPane(selectionPane)).visible).toBe(true)
    expect(await fs.readFile(marker, 'utf8')).toBe('started\nstarted\nstarted\n')
    expect(await application.evaluate((_electron, pane) => (globalThis as any).remoteLayoutRuntime.model.accountSeals[pane].headersHash, client.paneId)).toBe(receipt.headersHash)

    await application.evaluate(({ webContents }, id) => webContents.fromId(id)!.session.cookies.flushStore(), (await memoryPane(client.paneId)).webContentsId)
    await closeTestApplication(application)
    application = await launch(true, true)
    track()
    await expect.poll(() => application.evaluate(() => (globalThis as any).remoteLayoutRuntime?.state().plugins?.some((plugin: { id: string; enabled: boolean }) => plugin.id === 'bmux.tiktok' && plugin.enabled) ?? false)).toBe(true)
    await runJob('30000000-0000-4000-8000-000000000004')
    let hostMemory = () => application.evaluate(async (_electron, paneId) => {
      let runtime = (globalThis as any).remoteLayoutRuntime
      let memory = await runtime.execute({ method: 'memory' })
      return memory.current.panes.find((item: { paneId: string }) => item.paneId === paneId).webContentsId
    }, client.paneId)
    let contentsId = await hostMemory()
    expect(contentsId).not.toBeNull()

    await application.evaluate((_electron, id) => (globalThis as any).fixtureStoragePrompt.queue(id), contentsId)
    let pendingStorage = () => application.evaluate(() => (globalThis as any).remoteLayoutRuntime.state().permissions.filter((request: { permission: string }) => request.permission === 'storage-access').length)
    expect(await pendingStorage()).toBe(1)
    await expireIdle()
    await application.evaluate(() => (globalThis as any).remoteLayoutRuntime.execute({ method: 'settings.set', args: { key: 'memory.maxLoadedBackgroundPages', value: 8 } }))
    await expect.poll(hostMemory, { timeout: 35000 }).toBeNull()
    expect(await pendingStorage()).toBe(0)
    expect(await application.evaluate(() => (globalThis as any).fixtureStoragePrompt.replies)).toEqual([false])
    await expect(fs.stat(path.join(data, 'permissions.json'))).rejects.toHaveProperty('code', 'ENOENT')
    await application.evaluate(() => (globalThis as any).restoreClock())
    await runJob('30000000-0000-4000-8000-000000000005')
    expect(await hostMemory()).not.toBe(contentsId)
  } finally { await info.attach('electron-stderr',{body:stderr,contentType:'text/plain'}); await info.attach('restored-state',{body:JSON.stringify(await application.evaluate(() => { let runtime = (globalThis as any).remoteLayoutRuntime; return runtime ? {model:runtime.model,crashes:runtime.state().crashes} : {missingRuntime:true} }).catch(() => ({}))),contentType:'application/json'}); await closeTestApplication(application); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await fs.rm(directory,{recursive:true,force:true}) }
})
