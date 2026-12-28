import { expect, test } from 'vitest'
import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { DatabaseSync } from 'node:sqlite'
import { controlSocketPath, listenSocket, prepareControlSocket, removeSocket } from '../bin/ipc.mjs'

type Invoke = (args: string[], agentId?: string, environment?: NodeJS.ProcessEnv) => Promise<any>
type Request = { method: string, args: Record<string, unknown> }
let withControlServer = async (check: (invoke: Invoke, directory: string) => Promise<void>, reply: (request: Request) => unknown = request => ({ ok: true, result: request })) => {
  let directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-cli-agent-'))
  let socket = controlSocketPath(directory)
  let server = net.createServer(connection => {
    let input = ''
    connection.setEncoding('utf8')
    connection.on('data', chunk => {
      input += chunk
      if (input.includes('\n')) connection.end(JSON.stringify(reply(JSON.parse(input))))
    })
  })
  let invoke: Invoke = async (args: string[], agentId?: string, environment: NodeJS.ProcessEnv = {}) => {
    let { stdout } = await promisify(execFile)(process.execPath, ['bin/bmux.mjs', ...args], { env: { ...process.env, TMUX: undefined, TMUX_PANE: undefined, CODEX_THREAD_ID: undefined, CODEX_SESSION_ID: undefined, BMUX_DATA_DIR: directory, BMUX_OUTPUT: undefined, BMUX_AGENT_ID: agentId, BMUX_AGENT_NAME: undefined, BMUX_AGENT_PURPOSE: undefined, BMUX_AGENT_CONTEXT: undefined, BMUX_AGENT_TYPE: undefined, BMUX_AGENT_DATA: undefined, ...environment }, timeout: 5000 })
    return JSON.parse(stdout).result
  }
  try {
    prepareControlSocket(socket)
    await listenSocket(server, socket)
    await check(invoke, directory)
  } finally {
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()))
    removeSocket(socket)
    await fs.rm(directory, { recursive: true, force: true })
  }
}

test('browser, creation and RPC commands retain explicit targets', () => withControlServer(async (invoke) => {
  expect(await invoke(['--agent-id', '%42', 'navigate', '-t', '%3', 'http://fixture.test/'])).toEqual({ method: 'navigate', args: { pane: '%3', url: 'http://fixture.test/', agentId: '%42' } })
  expect(await invoke(['dom', '-t', '%3', '--agent-id', '%42', '--agent-name=Research agent', '--agent-purpose', 'Compare browser features'])).toMatchObject({ args: { pane: '%3', agentId: '%42', agentName: 'Research agent', agentPurpose: 'Compare browser features' } })
  expect(await invoke(['dom', '-t', '%3', '--agent-context', 'x'])).toMatchObject({ args: { agentContext: 'x' } })
  expect(await invoke(['dom', '-t', '%3'], undefined, { BMUX_AGENT_CONTEXT: 'tiktok' })).toMatchObject({ args: { agentContext: 'tiktok' } })
  expect(await invoke(['dom', '-t', '%3', '--agent-type', 'tmux', '--agent-data', '{"sessionId":"$1","windowId":"@2","paneId":"%42"}'])).toMatchObject({ args: { agentType: 'tmux', agentData: { sessionId: '$1', windowId: '@2', paneId: '%42' } } })
  expect(await invoke(['lock-viewport', '-t', 'work:3', '--width', '1512', '--height', '900'])).toEqual({ method: 'lock-viewport', args: { window: 'work:3', width: '1512', height: '900' } })
  for (let method of ['lock-window', 'unlock-window']) expect(await invoke([method, '-t', 'work:3'])).toEqual({ method, args: { window: 'work:3' } })
  expect(await invoke(['new-window', '-t', 'work', '--long', '--agent-id=worker'])).toEqual({ method: 'new-window', args: { session: 'work', agentId: 'worker' } })
  expect(await invoke(['kill-session', '-t', 'work notes', '--confirm'])).toEqual({ method: 'kill-session', args: { session: 'work notes', confirm: true } })
  expect(await invoke(['profile', 'delete', 'old work', '--confirm', '--long'])).toEqual({ method: 'profile.delete', args: { profile: 'old work', confirm: true } })
  expect(await invoke(['kill-session', '--session', '$2'])).toEqual({ method: 'kill-session', args: { session: '$2' } })
  expect(await invoke(['rpc', 'dom', '{"pane":"%3"}', '--agent-id', '%42'])).toEqual({ method: 'dom', args: { pane: '%3', agentId: '%42' } })
}))

test('movement aliases retain their client, target and agent', () => withControlServer(async (invoke) => {
  expect(await invoke(['movew', '-c', 'client', '-t', '2', '--agent-id', '%42'])).toMatchObject({ method: 'command-line', args: { client: 'client', agentId: '%42' } })
  for (let command of ['switchc', 'switch-client']) expect(await invoke([command, '-c', 'client', '-Zt%3', '--agent-id', '%42'])).toEqual({ method: 'command-line', args: { client: 'client', line: `\"${command}\" \"-c\" \"client\" \"-Zt%3\"`, agentId: '%42' } })
}))

test('--no-lock removes inherited agent data and preserves literal flags', () => withControlServer(async (invoke) => {
  expect(await invoke(['--no-lock', 'eval', '-t', '%3', 'document.title'], '%42', { BMUX_AGENT_DATA: 'invalid JSON', TMUX: '/missing/tmux', CODEX_THREAD_ID: 'inherited-thread' })).toEqual({ method: 'eval', args: { pane: '%3', expression: 'document.title' }, inputSource: 'human' })
  expect(await invoke(['rpc', 'type', '{"pane":"%3","text":"hello","agentId":"raw-agent","_automationLease":"stale"}', '--no-lock'], '%42')).toEqual({ method: 'type', args: { pane: '%3', text: 'hello' }, inputSource: 'human' })
  expect(await invoke(['type', '-t', '%3', '--text', '--no-lock'])).toEqual({ method: 'type', args: { pane: '%3', text: '--no-lock' } })
  expect(await invoke(['eval', '-t', '%3', '--', '--no-lock'])).toEqual({ method: 'eval', args: { pane: '%3', expression: '--no-lock' } })
}))

test('explicit and RPC identifiers override inherited identifiers', () => withControlServer(async (invoke) => {
  expect(await invoke(['dom', '-t', '%3'], '%42')).toEqual({ method: 'dom', args: { pane: '%3', agentId: '%42' } })
  expect(await invoke(['dom', '-t', '%3', '--agent-id', 'explicit'], '%42')).toMatchObject({ args: { agentId: 'explicit' } })
  expect(await invoke(['eval', '-t', '%3', '--', '--agent-id'])).toEqual({ method: 'eval', args: { pane: '%3', expression: '--agent-id' } })
  expect(await invoke(['type', '-t', '%3', '--selector', '#input', '--text', '--agent-id'])).toEqual({ method: 'type', args: { pane: '%3', selector: '#input', text: '--agent-id' } })
  expect(await invoke(['rpc', 'dom', '{"pane":"%3","agentId":"rpc-agent"}'], '%42')).toMatchObject({ args: { agentId: 'rpc-agent' } })
}))

test('incomplete and multiline agent identifiers are rejected', () => withControlServer(async (invoke) => {
  for (let args of [['dom', '-t', '%3', '--agent-id'], ['dom', '-t', '%3', '--agent-id='], ['dom', '-t', '%3', '--agent-id', 'bad\nidentifier']]) await expect(invoke(args)).rejects.toThrow()
}))

test.skipIf(process.platform === 'win32')('recorded agent terminal context follows its original pane', () => withControlServer(async (invoke, directory) => {
  let database = new DatabaseSync(path.join(directory, 'state_5.sqlite'))
  database.exec('CREATE TABLE threads (id TEXT, name TEXT, cwd TEXT, archived INTEGER)')
  database.prepare('INSERT INTO threads VALUES (?, ?, ?, 0)').run('publishing-thread', 'Publishing videos', path.join(directory, 'movies'))
  database.close()
  let commands = path.join(directory, 'commands')
  await fs.mkdir(commands)
  let panes = `$5\t@52\t%70\t64428\tcodex\tPublishing videos | movies\t${directory}\t/dev/ttys000\tpublishing\t7\n$5\t@59\t%76\t54617\tcodex\tHacking | deployments\t/k3s\t/dev/ttys000\tpublishing\t11\n`
  await fs.writeFile(path.join(commands, 'tmux'), `#!${process.execPath}\nprocess.stdout.write(${JSON.stringify(panes)})\n`, { mode: 0o755 })
  let env = { TMUX: '/tmp/fixture-tmux,123,5', TMUX_PANE: '%76', CODEX_THREAD_ID: 'publishing-thread', CODEX_HOME: directory, PATH: `${commands}${path.delimiter}${process.env.PATH}` }
  let actual = await invoke(['dom', '-t', '%31'], undefined, env)
  expect(actual).toMatchObject({ method: 'dom', args: { pane: '%31', agentId: 'publishing-thread', agentType: 'tmux', agentData: { sessionId: '$5', sessionName: 'publishing', windowId: '@52', windowIndex: '7', paneId: '%70' }, agentOrigin: { paneId: '%70', panePid: '64428', threadId: 'publishing-thread' } } })
  let context = await invoke(['agent', 'context'], undefined, env)
  expect(context.agentData.paneId).toBe('%70')
  await expect(invoke(['dom', '-t', '%31', '--agent-type', 'tmux', '--agent-data', '{"paneId":"%76"}'], undefined, env)).rejects.toThrow('The recorded agent terminal pane has changed')
}))

test('the CLI projects creation and discovery records, preserving raw RPC, overrides and literal arguments', async () => {
  let identity = { agentId: 'reader', agentName: 'Research', agentPurpose: 'Read fixture' }
  let pane = { id: '%7', title: 'Fixture', url: 'https://fixture.test/', profileId: 'bot', muted: true, zoom: 2, ...identity, agentData: { paneId: '%8' } }
  let window = { id: 'w', name: 'notes', number: 2, panes: [pane], layout: { kind: 'pane' } }
  let session = { id: 's', name: 'work', defaultProfileId: 'bot', windows: [window] }
  let profile = { id: 'bot', name: 'bot', background: true, history: ['private'] }
  let results: Record<string, unknown> = {
    'new-session': session, 'new-window': window, 'list-sessions': [session], 'list-windows': [window],
    'list-panes': [pane], 'new-pane': pane, 'split-window': pane, 'profile.list': [profile], 'profile.delete': profile,
  }
  await withControlServer(async invoke => {
    let ids = { id: '%7', profileId: 'bot', muted: true }
    let created = { ...ids, ...identity }
    let listed = { ...ids, title: pane.title, url: pane.url }
    expect(await invoke(['new-session', '--muted'])).toEqual({ id: 's', name: 'work', pane: '%7', windows: [{ id: 'w', panes: [created] }] })
    expect(await invoke(['new-window', '-t', 's'])).toEqual({ id: 'w', name: 'notes', pane: '%7', panes: [created] })
    expect(await invoke(['list-windows', '-t', 's'])).toEqual([{ id: 'w', name: 'notes', number: 2, panes: [listed] }])
    expect(await invoke(['list-panes', '-t', 'w'])).toEqual([listed])
    for (let verb of ['new-pane', 'split-window']) expect(await invoke([verb, '-t', '%1'])).toEqual(created)
    expect(await invoke(['profile', 'list'])).toEqual([{ id: 'bot', name: 'bot', background: true }])
    expect(await invoke(['profile', 'delete', 'bot', '--confirm'])).toEqual({ id: 'bot', name: 'bot' })
    expect(await invoke(['--brief', 'list-sessions'], undefined, { BMUX_OUTPUT: 'long' })).toEqual([{ id: 's', name: 'work', defaultProfileId: 'bot', windowCount: 1 }])
    expect(await invoke(['list-sessions', '--long'])).toEqual([session])
    expect(await invoke(['list-sessions'], undefined, { BMUX_OUTPUT: 'long' })).toEqual([session])
    expect(await invoke(['rpc', 'new-window', '{}'])).toEqual(window)
    expect(await invoke(['type', '-t', '%7', '--text', '--long'])).toMatchObject({ args: { text: '--long' } })
    expect(await invoke(['eval', '-t', '%7', '--', '--brief'])).toMatchObject({ args: { expression: '--brief' } })
    await expect(invoke(['new-session'], undefined, { BMUX_OUTPUT: 'invalid' })).rejects.toThrow('BMUX_OUTPUT')
  }, request => ({ ok: true, result: results[request.method] ?? request }))
})

test('wait-for forwards identity and lease and runs the requested command only on success', async () => {
  let requests: Request[] = []
  await withControlServer(async invoke => {
    let result = await invoke(['eval', '-t', '%3', '--wait-for', '#loaded', '--timeout', '500', 'document.title'], 'reader', { BMUX_AUTOMATION_LEASE: 'fixture' })
    let common = { pane: '%3', agentId: 'reader', _automationLease: 'fixture' }
    expect(requests).toEqual([
      { method: 'wait', args: { ...common, selector: '#loaded', state: 'visible', timeout: '500' } },
      { method: 'eval', args: { ...common, expression: 'document.title' } },
    ])
    expect(result).toBe('Ready')
    await expect(invoke(['screenshot', '-t', '%3', '--wait-for', '#missing', '--output', 'unused.png'])).rejects.toThrow()
    expect(requests.map(request => request.method)).toEqual(['wait', 'eval', 'wait'])
  }, request => {
    requests.push(request)
    return request.args.selector === '#missing' ? { ok: false, error: 'Wait timed out' } : { ok: true, result: 'Ready' }
  })
})

test('help is scoped to a command and can show the full reference without starting bmux', async () => {
  let help = async (...args: string[]) => (await promisify(execFile)(process.execPath, ['bin/bmux.mjs', ...args])).stdout
  expect((await help('--help')).length).toBeLessThan(1200)
  expect(await help('help', 'eval')).toEqual(await help('eval', '--help'))
  expect(await help('new-window', '--help')).toContain('--url URL')
  expect(await help('dom', '--help')).toContain('--limit N')
  expect(await help('wait', '--help')).not.toContain('profile create')
  expect(await help('help', 'all')).toContain('profile create')
  expect(await help('profile', 'delete', '--help')).toContain('bmux profile delete PROFILE --confirm')
})
