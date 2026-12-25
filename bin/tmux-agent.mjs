import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

let run = async (command, args, socketPath) => (await promisify(execFile)(command, args, {
  timeout: 5000, maxBuffer: 1024 * 1024,
  // ClawTab invokes tmux itself. Focus may run outside the caller's tmux server.
  env: socketPath ? { ...process.env, TMUX: socketPath + ',0,0' } : process.env,
})).stdout
let sessionDirectory = cwd => path.basename(cwd) || cwd
// tmux drops soft hyphens when storing a terminal title.
let terminalName = name => name?.replace(/\u00ad/g, '')
let paneName = title => title.split(' | ').at(-2)?.replace(/^[\u2800-\u28ff]\s*/, '').trim()

export let findAgentPane = (panes, processes, pid, thread) => {
  if (thread) {
    let directories = [sessionDirectory(thread.cwd), thread.projectDirectory].filter(Boolean)
    let matches = panes.filter(pane => !pane.dead && pane.command === 'codex' && terminalName(paneName(pane.title)) === terminalName(thread.name) && directories.includes(pane.title.split(' | ').at(-1)?.trim()))
    if (matches.length !== 1) throw new Error('Cannot identify a unique tmux pane for this agent thread; keep its terminal session name visible')
    return matches[0]
  }
  let seen = new Set()
  while (pid > 1 && !seen.has(pid)) {
    seen.add(pid)
    let pane = panes.find(pane => Number(pane.panePid) === pid)
    if (pane) return pane
    pid = processes.find(process => process.pid === pid)?.parent ?? 0
  }
  throw new Error('Cannot identify the calling tmux pane from its process ancestry')
}

let readThread = async (id, env) => {
  let directory = env.CODEX_HOME ?? path.join(os.homedir(), '.codex')
  let files = fs.readdirSync(directory).filter(file => /^state_\d+\.sqlite$/.test(file)).map(file => path.join(directory, file)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
  if (!files.length) throw new Error('Cannot find the agent thread database')
  let { DatabaseSync } = await import('node:sqlite')
  let database = new DatabaseSync(files[0], { readOnly: true })
  try {
    let thread = database.prepare('SELECT id, name, cwd FROM threads WHERE id = ? AND archived = 0').get(id)
    if (!thread) throw new Error('Cannot find the active Codex thread')
    if (!thread.name) return thread
    try {
      let repository = (await run('git', ['-C', thread.cwd, 'rev-parse', '--show-toplevel'])).trim()
      if (repository) thread.projectDirectory = sessionDirectory(repository)
    } catch {}
    return thread
  } finally { database.close() }
}

// Unnamed Codex sessions display a truncated prompt. Never match that text.
let unnamedThreadPane = async (panes, threadId, execute, socketPath, targeted) => {
  let live = panes.filter(pane => !pane.dead && pane.command === 'codex')
  let failure = new Error('Cannot verify a unique tmux pane for this unnamed Codex thread. Name the session or check ClawTab agent identities.')
  if (!live.length) throw failure
  if (targeted) {
    // Explicit requests and focus only inspect the recorded pane.
    let [pane] = live
    let info = await execute('cwt', ['agent', 'info', '--fast', pane.paneId], socketPath).catch(() => '')
    let [id, provider, session] = info.split('\n')
    if (id !== 'pane_id=' + pane.paneId || provider !== 'provider=codex' || session !== 'session_id=' + threadId) throw failure
    return pane
  }
  let identities
  try { identities = JSON.parse(await execute('cwt', ['agent', 'identities'], socketPath)) }
  catch { throw failure }
  if (!Array.isArray(identities)) throw failure
  let matches = identities.filter(item => item?.provider === 'codex' && item.session_id === threadId)
  if (matches.length !== 1) throw failure
  let [match] = matches
  let pane = live.find(p => p.paneId === match.pane_id && p.windowId === match.window_id && p.panePid === match.pane_pid)
  if (!pane) throw failure
  return pane
}

let listPanes = async (socket, execute) => {
  let fields = ['session_id', 'window_id', 'pane_id', 'pane_pid', 'pane_current_command', 'pane_title', 'pane_current_path', 'client_tty', 'session_name', 'window_index', 'pane_dead']
  let output = await execute('tmux', [...(socket ? ['-S', socket] : []), 'list-panes', '-a', '-F', fields.map(field => `#{${field}}`).join('\t')])
  return output.trimEnd().split('\n').filter(Boolean).map(line => {
    let [sessionId, windowId, paneId, panePid, command, title, cwd, clientTty, sessionName, windowIndex, dead] = line.split('\t')
    return { sessionId, windowId, paneId, panePid, command, title, cwd, clientTty, sessionName, windowIndex, dead: dead === '1' }
  })
}

export let resolveTmuxAgent = async ({ env = process.env, pid = process.pid, paneId, execute = run, threadForId = readThread } = {}) => {
  let socketPath = env.TMUX?.split(',')[0]
  let panes
  if (paneId) {
    let fields = ['session_id', 'window_id', 'pane_id', 'pane_pid', 'pane_current_command', 'pane_title', 'pane_current_path', 'client_tty', 'session_name', 'window_index', 'pane_dead']
    let output = await execute('tmux', [...(socketPath ? ['-S', socketPath] : []), 'display-message', '-p', '-t', paneId, fields.map(field => `#{${field}}`).join('\t')])
    let [sessionId, windowId, found, panePid, command, title, cwd, clientTty, sessionName, windowIndex, dead] = output.trimEnd().split('\t')
    if (found !== paneId || dead === '1') throw new Error('The recorded agent terminal pane has changed')
    panes = [{ sessionId, windowId, paneId: found, panePid, command, title, cwd, clientTty, sessionName, windowIndex, dead: false }]
  } else panes = await listPanes(socketPath, execute)
  let threadId = env.CODEX_THREAD_ID ?? env.CODEX_SESSION_ID
  let thread = threadId ? await threadForId(threadId, env) : undefined
  let processes = []
  if (!thread && !paneId) {
    let output = await execute('ps', ['-Ao', 'pid=,ppid='])
    processes = output.trim().split('\n').map(line => { let [pid, parent] = line.trim().split(/\s+/).map(Number); return { pid, parent } })
  }
  let pane
  if (thread && !thread.name) pane = await unnamedThreadPane(panes, threadId, execute, socketPath, !!paneId)
  else if (paneId && !thread) pane = panes[0]
  else pane = findAgentPane(panes, processes, pid, thread)
  let agentData = { sessionId: pane.sessionId, windowId: pane.windowId, paneId: pane.paneId, ...(pane.clientTty ? { clientTty: pane.clientTty } : {}), ...(pane.sessionName ? { sessionName: pane.sessionName } : {}), ...(pane.windowIndex ? { windowIndex: pane.windowIndex } : {}) }
  let agentOrigin = { type: 'tmux', paneId: pane.paneId, panePid: pane.panePid, ...(socketPath ? { socketPath } : {}), ...(threadId ? { threadId } : {}) }
  return { agentId: threadId ?? pane.paneId, agentType: 'tmux', agentData, agentOrigin }
}

export let identifyTmuxAgent = async (command, env = process.env, resolve = resolveTmuxAgent) => {
  let methods = ['navigate', 'wait', 'dom', 'eval', 'click', 'type', 'key', 'screenshot', 'cdp', 'back', 'forward', 'reload', 'hard-reload', 'scroll', 'history.go-to', 'forms.inspect', 'forms.fill', 'plugin.run', 'automation.acquire', 'new-window', 'new-pane', 'split-window', 'tab.create']
  if (!methods.includes(command.method) || command.args?.agentType && command.args.agentType !== 'tmux' || !env.TMUX) return command
  let args = command.args ?? {}
  let required = args.agentType || env.CODEX_THREAD_ID || env.CODEX_SESSION_ID
  if (!required && !env.CLAUDECODE) return command
  let context
  try { context = await resolve({ env, paneId: args.agentData?.paneId }) }
  catch (error) {
    // Claude can run outside its pane's process tree. Send the command without an ID then.
    if (!required) return command
    throw error
  }
  for (let key of ['sessionId', 'windowId', 'paneId']) {
    if (args.agentData?.[key] !== undefined && args.agentData[key] !== context.agentData[key]) throw new Error(`Agent terminal ${key} is ${context.agentData[key]}, but supplied ${args.agentData[key]}; run bmux agent context for the actual tmux IDs`)
  }
  return { ...command, args: { ...args, agentId: args.agentId ?? context.agentId, agentType: 'tmux', agentData: { ...args.agentData, ...context.agentData }, agentOrigin: context.agentOrigin } }
}

export let focusTmuxPane = async (data, origin, { env = process.env, execute = run, threadForId = readThread } = {}) => {
  if (origin?.type !== 'tmux' || origin.paneId !== data.paneId) throw new Error('Agent terminal context is unverified; refresh it with bmux agent context')
  let fields = ['session_id', 'window_id', 'pane_id', 'pane_pid', 'pane_current_command', 'pane_title', 'pane_current_path', 'client_tty', 'session_name', 'window_index', 'pane_dead']
  let output = await execute('tmux', [...(origin.socketPath ? ['-S', origin.socketPath] : []), 'display-message', '-p', '-t', origin.paneId, fields.map(field => `#{${field}}`).join('\t')])
  let [sessionId, windowId, paneId, panePid, command, title, cwd, clientTty, sessionName, windowIndex, dead] = output.trimEnd().split('\t')
  let pane = { sessionId, windowId, paneId, panePid, command, title, cwd, clientTty, sessionName, windowIndex, dead: dead === '1' }
  if (paneId !== origin.paneId || panePid !== origin.panePid || pane.dead) throw new Error('The agent terminal pane has changed; refresh its context')
  if (origin.threadId) {
    let thread = await threadForId(origin.threadId, env)
    try {
      if (thread.name) findAgentPane([pane], [], 0, thread)
      else await unnamedThreadPane([pane], origin.threadId, execute, origin.socketPath, true)
    } catch { throw new Error('The recorded agent conversation has changed; refresh its context') }
  }
  return pane.paneId
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv[2] !== 'focus-pane') throw new Error('Use bmux agent context to identify the calling terminal')
    let data = JSON.parse(process.env.BMUX_AGENT_DATA ?? '{}'), origin = JSON.parse(process.env.BMUX_AGENT_ORIGIN ?? 'null')
    process.stdout.write(`${await focusTmuxPane(data, origin)}\n`)
  } catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1 }
}
