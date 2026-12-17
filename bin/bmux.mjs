#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import net from 'node:net'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { runtimeDataDirectory, developmentExecutable, macAppCandidates } from './runtime-paths.mjs'
import { controlSocketPath } from './ipc.mjs'
import { isAutoStartPaused, resumeAutoStart } from './startup-policy.mjs'
import { identifyTmuxAgent, resolveTmuxAgent } from './tmux-agent.mjs'

let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let argv = process.argv.slice(2)
let help = `bmux — bmux control and browser automation

All responses are JSON. IDs returned by list commands are stable across view transfers.

Host:     host (foreground browser runtime; requires a display on Linux)

Profiles: profile list | profile create NAME [--background] | profile rename PROFILE NAME
Import:   import-brave [--source BRAVE_USER_DATA_DIRECTORY]
Sessions: new-session -s NAME [--profile PROFILE] | list-sessions | rename-session -t SESSION -n NAME
          kill-session -t SESSION --confirm
Clients:  attach-session -t SESSION | list-clients | detach-client -c CLIENT | activate-client -c CLIENT
          switchc [-ElnprZ] [-c CLIENT] [-O name|size|creation|activity] [-t TARGET] [-T TABLE]
          switch-client -c CLIENT -t SESSION | select-window -c CLIENT -t WINDOW
Windows:  new-window -t SESSION [-n NAME] [--profile PROFILE] | list-windows -t SESSION
          rename-window -t WINDOW -n NAME | kill-window -t WINDOW [--confirm]
          lock-window -t WINDOW | unlock-window -t WINDOW (a locked window and its session cannot be closed)
          lock-viewport -t WINDOW [--width W --height H] | unlock-viewport -t WINDOW
          movew [-c CLIENT] [-s WINDOW] -t [SESSION:]INDEX [-a|-b] [-d]
          swapw [-c CLIENT] [-s WINDOW] -t WINDOW [-d]
Panes:    split-window -t PANE [-h|-v] [--profile PROFILE] [--url URL]
          list-panes -t WINDOW | select-pane -c CLIENT -t PANE
          pane keep-alive -t PANE --enabled[=true|false]
          move-pane -t PANE --window WINDOW | kill-pane -t PANE [--confirm]
          new-pane -t PANE [--url URL] | break-pane -t PANE --floating (or -W)
          join-pane -t PANE [--destination PANE] [-h|-v]
          move-pane -t PANE --x X --y Y | resize-pane -t PANE --width W --height H
          joinp|movep [-c CLIENT] [-s PANE] -t [SESSION:]WINDOW[.PANE] [-h|-v] [-b] [-d]
          breakp [-c CLIENT] [-s PANE] [-t SESSION:INDEX] [-n NAME] [-d] [-W]
          swapp [-c CLIENT] [-s PANE] [-t PANE] [-U|-D] [-d] [-Z]
          rotatew [-c CLIENT] [-t WINDOW] [-U|-D] [-Z]
Layouts:  select-layout -t WINDOW tiled|even-horizontal|even-vertical
          maximize-pane -t PANE width|height
          save-layout -t WINDOW -n NAME | list-layouts
          restore-layout -t WINDOW -n NAME --confirm
Browser:  navigate -t PANE URL | dom -t PANE [--html] | eval -t PANE EXPRESSION [--file FILE]
          PANE accepts a global ID (%29), SESSION:WINDOW (gp:6), or SESSION:WINDOW.PANE (gp:6.0).
          screenshot -t PANE --output FILE [--viewport]
          click -t PANE --selector CSS | type -t PANE --selector CSS --text TEXT
          key -t PANE Enter | wait -t PANE --selector CSS [--state attached|detached|visible|hidden] [--timeout 15000]
          wait -t PANE --expression JS | wait -t PANE --ms 1000
          cdp -t PANE METHOD [JSON_PARAMS] | back -t PANE | forward -t PANE | reload -t PANE
Tools:    dark on|off|system|inherit -t PANE [--scope site|profile|global]
          adblock on|off|inherit -t PANE [--scope site|profile|global]
          update-filters | reload-scripts
Other:    permission list | permission respond ID [--allow]
          settings agent-idle-unload [MINUTES] (unload idle agent pages; 0 turns it off)
          settings prefix LETTER | downloads [--profile PROFILE_ID] | status | quit
          memory [--history]
          download pause|resume|cancel|reveal ID --profile PROFILE_ID
          completions zsh (print shell completion script)
Observe:  observe -t PANE --format webm > session.webm (Ctrl-C stops capture)
Record:   record start -t PANE [--host HOST --session SESSION --generation GENERATION]
          record stop ID | record list | record folder | record reveal ID | record play ID
Hooks:    hooks list | hooks create --file JSON | hooks update ID --file JSON
          hooks enable|disable|delete|test|deliveries ID
          Hook JSON can be passed with --stdin to keep tokens out of command arguments.
Plugins:  plugin list | plugin run ID/ACTION [-t PANE] [--parameters JSON]
          plugin runs | plugin cancel RUN_ID | plugin reload
          plugin host METHOD [JSON_ARGS | --stdin] (inside plugin scripts)
Automation: automation status | automation safety | automation acquire -t PANE --url URL | automation release
            remote attention -t PANE --episode STABLE_ID [--wait] (pause for human help)
            remote attention-wait -t PANE --episode STABLE_ID [--timeout 300000]
            remote attention-verify -t PANE --episode STABLE_ID --attempt ID --outcome verified|verification-failed
            Set BMUX_AUTOMATION_LEASE for subsequent browser commands.
            Agent identity is optional. Use --no-lock for immediate input without pane locks, agent pacing or feedback.
            Add --agent-name NAME, --agent-purpose REASON, --agent-context PLATFORM, --agent-type TYPE and --agent-data JSON for agent details.
            agent context prints verified tmux context for the calling agent.
Extensions: extension list|load PATH|enable ID|disable ID|open ID|options ID|remove ID --profile PROFILE
            extension install-bitwarden --profile PROFILE
Advanced: rpc METHOD JSON_ARGS

CLI browser actions never activate macOS windows. attach-session and activate-client do.
Set BMUX_DATA_DIR for an isolated instance, BMUX_APP for a packaged .app.
The previous BROWMUX_DATA_DIR and BROWMUX_APP names remain accepted.
`
if (!argv.length || argv.includes('--help') || argv[0] === 'help') { process.stdout.write(help); process.exit(0) }
let defaultDataDirectory = runtimeDataDirectory(process.platform, os.homedir(), {})
let legacyDataDirectory = process.platform === 'darwin' && [path.join(os.homedir(), 'Library', 'Application Support', 'Browmux'), path.join(os.homedir(), 'Library', 'Application Support', 'Bmux')].find(directory => fs.existsSync(directory))
let configuredDataDirectory = process.env.BMUX_DATA_DIR ?? process.env.BROWMUX_DATA_DIR
if (!configuredDataDirectory && !fs.existsSync(defaultDataDirectory) && legacyDataDirectory) fs.renameSync(legacyDataDirectory, defaultDataDirectory)
let dataDirectory = runtimeDataDirectory(process.platform, os.homedir(), process.env)
let socketPath = controlSocketPath(dataDirectory)

let parse = () => {
  let info = { agentId: process.env.BMUX_AGENT_ID, agentName: process.env.BMUX_AGENT_NAME, agentPurpose: process.env.BMUX_AGENT_PURPOSE, agentContext: process.env.BMUX_AGENT_CONTEXT, agentType: process.env.BMUX_AGENT_TYPE, agentData: process.env.BMUX_AGENT_DATA }
  let human = false
  let explicit = new Set()
  let flags = { '--agent-id': 'agentId', '--agent-name': 'agentName', '--agent-purpose': 'agentPurpose', '--agent-context': 'agentContext', '--agent-type': 'agentType', '--agent-data': 'agentData' }
  let switches = new Set(['confirm', 'background', 'html', 'allow', 'viewport', 'next', 'floating', 'history', 'enabled', 'wait', 'stdin', 'no-start', 'h', 'v', 'W', 'a', 'b', 'd', 'U', 'D', 'Z'])
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === '--') break
    let flag = argv[index].split('=')[0], key = flags[flag]
    if (flag === '--no-lock') {
      if (argv[index] !== '--no-lock') throw new Error('Use --no-lock without a value')
      human = true; argv.splice(index, 1); index--
    } else if (key) {
      let inline = argv[index].includes('='), value = inline ? argv[index].slice(flag.length + 1) : argv[index + 1]
      if (!value || value.startsWith('--')) throw new Error(`Missing value for ${flag}`)
      info[key] = value; explicit.add(key); argv.splice(index, inline ? 1 : 2); index--
    } else if (argv[index].startsWith('-') && !argv[index].includes('=') && !switches.has(argv[index].replace(/^-+/, '')) && !(['switchc', 'switch-client'].includes(argv[0]) && /^-(?:[ElnprZ]+|[ElnprZ]*[ctTO].+)$/.test(argv[index]))) index++
  }
  if (human) info = {}
  for (let [key, value] of Object.entries(info)) if (key !== 'agentData' && value !== undefined && (!value.trim() || value.length > (key === 'agentPurpose' ? 1000 : 128) || /[\x00-\x1f\x7f]/.test(value))) throw new Error(`Invalid ${key}`)
  if (info.agentData !== undefined) { info.agentData = JSON.parse(info.agentData); if (!info.agentData || typeof info.agentData !== 'object' || Array.isArray(info.agentData)) throw new Error('agentData must be a JSON object') }
  let identify = command => {
    let args = { ...command.args }
    if (human) {
      for (let key of ['agentId', 'agentName', 'agentPurpose', 'agentContext', 'agentType', 'agentData', 'agentOrigin', '_automationLease']) delete args[key]
      return { ...command, args, inputSource: 'human' }
    }
    for (let [key, value] of Object.entries(info)) if (value !== undefined && (explicit.has(key) || args[key] === undefined)) args[key] = value
    return { ...command, args }
  }
  return identify(parseCommand())
}
let parseCommand = () => {
  let targetIndex = argv.findIndex(item => ['-t', '--target'].includes(item))
  let target = targetIndex >= 0 ? argv[targetIndex + 1] : argv.find(item => /^(?:-t|--target)=/.test(item))?.split('=').slice(1).join('=')
  let movement = ['movep', 'joinp', 'breakp', 'break-pane', 'swapp', 'swap-pane', 'rotatew', 'rotate-window', 'swapw', 'swap-window', 'movew', 'move-window', 'renumber-windows'].includes(argv[0])
    || ['move-pane', 'join-pane'].includes(argv[0]) && !argv.some(item => /^--(?:pane|window|destination|x|y)(?:=|$)/.test(item)) && (argv.some(item => /^(?:-s|--source)(?:=|$)/.test(item)) || !target || !/^(?:%\d+|pane_.+)$/.test(target))
  if (movement || ['switchc', 'switch-client'].includes(argv[0])) {
    let clientIndex = argv.findIndex(item => ['-c', '--client'].includes(item))
    let client = clientIndex >= 0 ? argv[clientIndex + 1] : argv.find(item => /^(?:-c|--client)=/.test(item))?.split('=').slice(1).join('=') ?? argv.find(item => /^-c[^=]/.test(item))?.slice(2)
    return { method: 'command-line', args: { line: argv.map(item => JSON.stringify(item)).join(' '), ...(client ? { client } : {}) } }
  }
  let command = argv.shift()
  if (command === 'movew') command = 'move-window'
  if (command === 'tab') throw new Error('Unknown command: tab')
  let subcommand = ['remote', 'plugin', 'profile', 'permission', 'settings', 'download', 'extension', 'automation', 'agent', 'pane', 'record', 'hooks'].includes(command) ? argv.shift() : null
  let args = {}
  let positional = []
  let boolean = new Set(['confirm', 'background', 'html', 'allow', 'viewport', 'next', 'floating', 'history', 'enabled', 'wait', 'stdin', 'no-start'])
  let aliases = { t: 'target', s: 'name', n: 'name', c: 'client', o: 'output', W: 'floating' }
  while (argv.length) {
    let item = argv.shift()
    if (item === '-h' || item === '-v') { args.axis = item === '-h' ? 'horizontal' : 'vertical'; continue }
    if (item === '--') { positional.push(...argv); break }
    if (!item.startsWith('-')) { positional.push(item); continue }
    let raw = item.replace(/^-+/, '')
    let equal = raw.indexOf('=')
    let key = equal >= 0 ? raw.slice(0, equal) : raw
    key = aliases[key] ?? key
    let value = equal >= 0 ? raw.slice(equal + 1) : boolean.has(key) ? true : argv.shift()
    if (value === undefined) throw new Error(`Missing value for ${item}`)
    args[key] = key === 'enabled' && (value === 'true' || value === 'false') ? value === 'true' : value
  }
  if (command === 'dark' || command === 'adblock') {
    let value = positional[0] ?? 'toggle'
    if (command === 'dark' && value === 'on') value = 'dark'
    if (command === 'adblock' && ['on', 'off'].includes(value)) value = value === 'on'
    return { method: 'browser.set', args: { pane: args.target ?? args.pane, setting: command === 'dark' ? 'darkMode' : 'adblock', value, scope: args.scope ?? (command === 'dark' ? 'profile' : 'site') } }
  }
  if (command === 'update-filters') return { method: 'browser.update-filters' }
  if (command === 'reload-scripts') return { method: 'browser.reload-scripts' }
  if (command === 'rpc') return { method: positional[0], args: JSON.parse(positional[1] ?? '{}') }
  let method = subcommand ? `${command}.${subcommand === 'new' ? 'create' : subcommand}` : command
  if (method === 'extension.load') { if (!positional[0]) throw new Error('Extension path is required'); args.path = path.resolve(positional[0]) }
  if (['extension.open', 'extension.options', 'extension.enable', 'extension.disable', 'extension.remove'].includes(method)) args.id = positional[0]
  let targetKeys = {
    'rename-session': 'session', 'kill-session': 'session', 'attach-session': 'session', 'switch-client': 'session', 'new-window': 'session', 'list-windows': 'session',
    'select-layout': 'window', 'maximize-pane': 'pane', 'select-window': 'window', 'rename-window': 'window', 'kill-window': 'window', 'lock-window': 'window', 'unlock-window': 'window', 'lock-viewport': 'window', 'unlock-viewport': 'window', 'list-panes': 'window', 'save-layout': 'window', 'restore-layout': 'window', 'resize-pane': 'window', 'move-window': 'position',
    'split-window': 'pane', 'select-pane': 'pane', 'move-pane': 'pane', 'kill-pane': 'pane', 'new-pane': 'pane', 'break-pane': 'pane', 'join-pane': 'pane',
  }
  if (method === 'select-layout') args.layout = positional[0]
  if (method === 'maximize-pane') args.dimension = positional[0]
  if (method === 'resize-pane' && !args.split && (args.width !== undefined || args.height !== undefined)) targetKeys[method] = 'pane'
  if (args.target !== undefined) { args[targetKeys[method] ?? 'pane'] = args.target; delete args.target }
  if (method === 'move-window') args.position ??= positional[0]
  if (method === 'profile.create') args.name = positional[0] ?? args.name
  if (method === 'profile.rename') { args.profile = positional[0]; args.name = positional[1] ?? args.name }
  if (method === 'navigate') args.url = positional[0] ?? args.url
  if (method === 'eval') args.expression = args.file ? fs.readFileSync(path.resolve(args.file), 'utf8') : positional[0] ?? args.expression
  if (method === 'key') args.key = positional[0] ?? args.key
  if (method === 'cdp') { args.method = positional[0]; args.params = JSON.parse(positional[1] ?? '{}') }
  if (method === 'screenshot') { args.output = args.output ? path.resolve(args.output) : undefined; args.fullPage = args.viewport !== true }
  if (command === 'download') args.id = positional[0] ?? args.id
  if (method === 'permission.respond') args.id = positional[0] ?? args.id
  if (method === 'settings.prefix') args.key = positional[0] ?? args.key
  if (method === 'settings.agent-idle-unload' && positional[0] !== undefined) args.minutes = Number(positional[0])
  if (method === 'plugin.run') { args.action = positional[0]; args.parameters = JSON.parse(args.parameters ?? '{}') }
  if (['record.stop','record.reveal','record.play'].includes(method)) args.id=positional[0]??args.id
  if(command === 'hooks'){args.id=positional[0]??args.id;if(['create','update'].includes(subcommand))args.config=JSON.parse(fs.readFileSync(args.stdin ? 0 : path.resolve(args.file),'utf8'))}
  if(method === 'record.event')args.event=JSON.parse(fs.readFileSync(args.stdin ? 0 : path.resolve(args.file),'utf8'))
  if (method === 'plugin.cancel') args.id = positional[0]
  if (method === 'automation.release') args.token = process.env.BMUX_AUTOMATION_LEASE
  if (process.env.BMUX_AUTOMATION_LEASE && !method.startsWith('automation.')) args._automationLease = process.env.BMUX_AUTOMATION_LEASE
  return { method, args }
}

let request = (command, socket = socketPath, timeout = 90_000) => new Promise((resolve, reject) => {
  if (command.method === 'remote.attention-wait' || command.method === 'remote.attention' && command.args?.wait) timeout = Math.min(Math.max(Number(command.args?.timeout) || 300000,1),3600000) + 10000
  let connection = net.createConnection(socket)
  let result = ''
  connection.setEncoding('utf8')
  connection.setTimeout(timeout, () => connection.destroy(new Error('bmux command timed out')))
  connection.on('connect', () => connection.write(`${JSON.stringify(command)}\n`))
  connection.on('data', chunk => { result += chunk })
  connection.on('error', reject)
  connection.on('end', () => { try { resolve(JSON.parse(result)) } catch { reject(new Error('Invalid response from bmux')) } })
})
// Raw observation streams share the recorder's bounded writer and lifetime.
let observe = async id => {
  let stopping=false,offset=0,fd
  let stop=()=>{stopping=true}
  process.on('SIGINT',stop);process.on('SIGTERM',stop)
  let outputError
  let fail=error=>{outputError=error;stopping=true}
  process.stdout.on('error',fail)
  try {
    while(true){
      if(stopping)await request({method:'record.stop',args:{id}})
      let response=await request({method:'record.list'})
      if(!response.ok)throw new Error(response.error)
      let record=response.result.find(item=>item.id===id),clip=record?.clips[0]
      if(!record)throw new Error('Observation no longer exists')
      if(record.error)throw new Error(record.error)
      if(outputError)throw outputError
      if(clip && (fd!==undefined || fs.existsSync(clip.file))){
        fd??=fs.openSync(clip.file,'r')
        let bytes=Buffer.alloc(65536),read
        while((read=fs.readSync(fd,bytes,0,bytes.length,offset))>0){
          offset+=read
          if(!process.stdout.write(bytes.subarray(0,read)))await new Promise((resolve,reject)=>{let drained=()=>{process.stdout.off('error',failed);resolve()},failed=error=>{process.stdout.off('drain',drained);reject(error)};process.stdout.once('drain',drained);process.stdout.once('error',failed)})
          bytes=Buffer.alloc(65536)
        }
        if(record.finishedAt && clip.complete)break
      }else if(record.finishedAt)break
      await new Promise(resolve=>setTimeout(resolve,250))
    }
  }finally{
    process.off('SIGINT',stop);process.off('SIGTERM',stop);process.stdout.off('error',fail)
    if(fd!==undefined)fs.closeSync(fd)
    await request({method:'record.stop',args:{id}}).catch(()=>undefined)
  }
}
let start = async (foreground = false) => {
  if (foreground) resumeAutoStart(dataDirectory)
  else if (isAutoStartPaused(dataDirectory)) throw new Error('bmux was quit. Open bmux to resume background browsing.')
  let binary = process.platform === 'win32' ? 'bmux.exe' : 'bmux'
  let packaged = process.env.BMUX_APP ?? process.env.BROWMUX_APP ?? (process.platform === 'darwin' ? macAppCandidates(os.homedir()) : [path.join(root, binary), path.join(root, '..', binary)]).find(candidate => fs.existsSync(candidate) && (candidate.endsWith('.app') || fs.statSync(candidate).isFile()))
  let executable
  let args = ['--background']
  if (packaged) executable = packaged.endsWith('.app') ? path.join(packaged, 'Contents', 'MacOS', path.basename(packaged, '.app')) : packaged
  else {
    if (process.platform === 'darwin') throw new Error('Installed bmux app not found. Run BMUX_OUTPUT_DIR="$HOME/workspace/_tools" pnpm package')
    executable = developmentExecutable(root, process.platform)
    args.unshift(root)
    if (!fs.existsSync(path.join(root, 'out/main/index.js'))) throw new Error('Build bmux first: pnpm build')
  }
  if (!fs.existsSync(executable)) throw new Error('Electron not found. Run pnpm install, or set BMUX_APP to bmux.app')
  if (foreground) {
    let env = { ...process.env, BMUX_BACKGROUND: '1', BMUX_AUTOSTART: '0', BMUX_DATA_DIR: dataDirectory }
    delete env.ELECTRON_RUN_AS_NODE
    let child = spawn(executable, args, { stdio: 'inherit', env })
    for (let signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => child.kill(signal))
    let code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', (code, signal) => resolve(code ?? (signal ? 1 : 0))) })
    process.exit(code)
  }
  fs.mkdirSync(dataDirectory, { recursive: true, mode: 0o700 })
  let log = fs.openSync(path.join(dataDirectory, 'server.log'), 'a', 0o600)
  let env = { ...process.env, BMUX_BACKGROUND: '1', BMUX_AUTOSTART: '1' }
  if (configuredDataDirectory) env.BMUX_DATA_DIR = dataDirectory
  delete env.ELECTRON_RUN_AS_NODE
  let child = spawn(executable, args, { detached: true, stdio: ['ignore', log, log], env })
  child.on('error', () => undefined)
  child.unref()
  fs.closeSync(log)
  for (let index = 0; index < 100; index++) {
    try { await request({ method: 'status' }); return } catch { await new Promise(resolve => setTimeout(resolve, 150)) }
  }
  throw new Error(`bmux did not start. Inspect ${path.join(dataDirectory, 'server.log')}`)
}
try {
  if (argv[0] === 'host') {
    if (argv.length !== 1) throw new Error('Usage: bmux host')
    await start(true)
  }
  if (argv[0] === 'completions') {
    if (argv.length !== 2 || argv[1] !== 'zsh') throw new Error('Usage: bmux completions zsh')
    process.stdout.write(fs.readFileSync(path.join(root, 'bin', '_bmux'), 'utf8'))
    process.exit(0)
  }
  if (argv[0] === 'plugin' && argv[1] === 'host') {
    let socket = process.env.BMUX_PLUGIN_SOCKET, token = process.env.BMUX_PLUGIN_TOKEN, runId = process.env.BMUX_PLUGIN_RUN_ID
    if (!socket || !token || !runId) throw new Error('Plugin host is available only inside an invocation')
    let args = JSON.parse(argv[3] === '--stdin' ? fs.readFileSync(0, 'utf8') : argv[3] ?? '{}')
    let response = await request({ runId, token, method: argv[2], args }, socket, 3_610_000)
    process.stdout.write(JSON.stringify(response) + '\n')
    process.exit(response.ok ? 0 : 1)
  }
  let command = parse()
  if (command.method === 'agent.context') {
    process.stdout.write(`${JSON.stringify({ ok: true, result: await resolveTmuxAgent() })}\n`)
    process.exit(0)
  }
  let observing=command.method==='observe'
  if(observing){if(command.args?.format && command.args.format!=='webm')throw new Error('Observation streams use WebM');command={...command,method:'record.start'}}
  if (command.inputSource !== 'human') command = await identifyTmuxAgent(command)
  let response
  try { response = await request(command) } catch (error) {
    if (!['ENOENT', 'ECONNREFUSED'].includes(error.code)) throw error
    if(command.args?.['no-start'])throw new Error('BMUX is not running')
    if (command.method === 'quit') { process.stdout.write(`${JSON.stringify({ ok: true, result: { running: false } })}\n`); process.exit(0) }
    await start()
    response = await request(command)
  }
  if(observing && response.ok)await observe(response.result.id)
  else process.stdout.write(`${JSON.stringify(response)}\n`)
  if (!response.ok) process.exitCode = 1
} catch (error) {
  process.stderr.write(`${JSON.stringify({ ok: false, error: error.message })}\n`)
  process.exitCode = 1
}
