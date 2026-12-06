import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import http from 'node:http'
import net from 'node:net'
import { controlSocketPath } from '../bin/ipc.mjs'

let exec = promisify(execFile)
let root = process.cwd()
let data = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-package-'))
let appPath = path.resolve(process.env.BMUX_APP ?? process.env.BROWMUX_APP ?? path.resolve(process.env.BMUX_OUTPUT_DIR || 'build', 'bmux.app'))
let env = { ...process.env, BMUX_AGENT_ID: 'package-smoke', BMUX_APP: appPath, BMUX_DATA_DIR: data, BMUX_CONFIG: path.join(data, 'config.yaml'), BMUX_TRACE_CLIENT_STARTUP: '1' }
let pid
let request = method => new Promise((resolve, reject) => {
  let connection = net.createConnection(controlSocketPath(data)), response = ''
  connection.setEncoding('utf8')
  connection.setTimeout(3000, () => connection.destroy(new Error(`${method} timed out`)))
  connection.on('connect', () => connection.write(JSON.stringify({ method }) + '\n'))
  connection.on('data', chunk => { response += chunk })
  connection.on('error', reject)
  connection.on('end', () => { try { resolve(JSON.parse(response)) } catch (error) { reject(error) } })
})
let command = async (...args) => {
  console.log(`Package smoke: ${args[0]}`)
  let result = await exec(process.execPath, [path.join(appPath, 'Contents', 'Resources', 'bin', 'bmux.mjs'), ...args], { env, timeout: 30000, maxBuffer: 8 * 1024 * 1024 })
  let response = JSON.parse(result.stdout)
  assert.equal(response.ok, true)
  return response.result
}
let frontmost = async () => {
  let deadline = Date.now() + 10000
  for (;;) {
    try { return (await exec('/usr/bin/osascript', ['-e', 'tell application "System Events" to get unix id of first application process whose frontmost is true'], { timeout: 3000 })).stdout.trim() }
    catch (error) {
      // AppKit can briefly have no frontmost application after the prior run exits.
      if (!error.stderr?.includes('(-1719)') || Date.now() >= deadline) throw error
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  }
}
let server = http.createServer((_request, response) => { response.writeHead(200, { 'Content-Type': 'text/html' }); response.end('<!doctype html><title>Packaged bmux</title><input id="text"><div style="height:1800px">Package fixture</div><footer>Full document bottom</footer>') })
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
try {
  // The host CLI must be executable outside app.asar by arbitrary plugin scripts.
  let pluginDirectory = path.join(data, 'plugins', 'local.page-tools')
  await fs.cp(path.join(appPath, 'Contents', 'Resources', 'plugins', 'local.page-tools'), pluginDirectory, { recursive: true })
  await fs.writeFile(path.join(data, 'config.yaml'), 'keyboard: {}\nautomaticUpdates: false\nplugins:\n  local.page-tools:\n    enabled: true\n')
  let finder = (await exec('/usr/bin/osascript', ['-e', 'tell application "Finder" to activate', '-e', 'tell application "System Events" to get unix id of application process "Finder"'], { timeout: 10000 })).stdout.trim()
  let focusDeadline = Date.now() + 10000
  while (await frontmost() !== finder) {
    assert.ok(Date.now() < focusDeadline, 'Finder did not become frontmost before package startup')
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  let before = finder
  let session = await command('new-session', '-s', 'packaged', '--profile', 'bot')
  pid = (await command('diagnostics')).pid
  let pane = session.windows[0].panes[0]
  await command('navigate', '-t', pane.id, `http://127.0.0.1:${server.address().port}`)
  await command('type', '-t', pane.id, '--selector', '#text', '--text', 'Packaged input')
  await command('key', '-t', pane.id, 'Meta+A')
  await command('type', '-t', pane.id, '--text', 'Replaced')
  assert.equal(await command('eval', '-t', pane.id, 'document.querySelector("#text").value'), 'Replaced')
  assert.match((await command('dom', '-t', pane.id)).content, /Full document bottom/)
  let plugin = await command('plugin', 'run', 'local.page-tools/title', '-t', pane.id)
  let pluginRun
  for (let attempt = 0; attempt < 50; attempt++) {
    pluginRun = (await command('plugin', 'runs')).find(run => run.id === plugin.id)
    if (!['queued', 'running'].includes(pluginRun?.status)) break
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  assert.equal(pluginRun.status, 'completed')
  assert.equal(pluginRun.result.result, 'Packaged bmux')
  let imagePath = path.join(data, 'page.png')
  await command('screenshot', '-t', pane.id, '--output', imagePath)
  let png = await fs.readFile(imagePath)
  assert.ok(png.readUInt32BE(20) > 1800)
  assert.equal(await frontmost(), before, 'Packaged background startup or automation stole focus')
  let client = await command('attach-session', '-t', 'packaged')
  assert.equal((await command('list-clients')).length, 1)
  await command('detach-client', '-c', client.id)
  assert.equal(await command('eval', '-t', pane.id, 'document.title'), 'Packaged bmux')
  console.log(JSON.stringify({ packagedApp: appPath, passed: ['silent CLI startup', 'CLI argument parsing', 'packaged plugin host and example', 'typing and modifier keys', 'DOM extraction', 'full-page PNG', 'unchanged macOS focus', 'client attach/detach', 'detached page lifetime'] }))
} catch (error) {
  pid ??= (await request('diagnostics').catch(() => undefined))?.result?.pid
  let output = path.join(root, 'test-results', 'package-smoke', path.basename(data))
  await fs.mkdir(output, { recursive: true })
  await fs.writeFile(path.join(output, 'failure.txt'), error.stack ?? String(error))
  await exec('/usr/sbin/screencapture', ['-x', path.join(output, 'desktop.png')], { timeout: 5000 }).catch(() => undefined)
  await fs.copyFile(path.join(data, 'server.log'), path.join(output, 'server.log')).catch(() => undefined)
  if (pid) await exec('/usr/bin/sample', [String(pid), '3', '-file', path.join(output, 'main-process.txt')], { timeout: 10000 }).catch(() => undefined)
  console.error(`Package smoke diagnostics: ${output}`)
  throw error
} finally {
  await request('quit').catch(() => undefined)
  if (pid) {
    let deadline = Date.now() + 5000
    let killed = false
    for (;;) {
      try { process.kill(pid, 0) } catch { break }
      if (Date.now() >= deadline) {
        if (killed) throw new Error('Packaged test process did not exit after SIGKILL')
        try { process.kill(pid, 'SIGKILL') } catch (error) { if (error.code !== 'ESRCH') throw error }
        killed = true
        deadline = Date.now() + 5000
      }
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  }
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  await fs.rm(data, { recursive: true, force: true })
}
