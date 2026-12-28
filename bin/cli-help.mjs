let full = `bmux — bmux control and browser automation

JSON output defaults to brief. Use --long or set BMUX_OUTPUT=long for complete records. --brief overrides it.

Host:     host (foreground browser runtime; requires a display on Linux)

Profiles: profile list | profile create NAME [--background] | profile rename PROFILE NAME
          profile delete PROFILE --confirm
Import:   import-brave [--source BRAVE_USER_DATA_DIRECTORY]
Sessions: new-session [-s NAME] [--profile PROFILE] [--muted] | list-sessions | rename-session -t SESSION -n NAME
          kill-session -t SESSION --confirm
Clients:  attach-session -t SESSION | list-clients | detach-client -c CLIENT | activate-client -c CLIENT
          switchc [-ElnprZ] [-c CLIENT] [-O name|size|creation|activity] [-t TARGET] [-T TABLE]
          switch-client -c CLIENT -t SESSION | select-window -c CLIENT -t WINDOW
Windows:  new-window -t SESSION [-n NAME] [--profile PROFILE] [--url URL] [--muted] | list-windows -t SESSION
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
Browser:  navigate -t PANE URL | dom -t PANE [--html] [--selector CSS] [--limit N]
          eval -t PANE JS | eval -t PANE --file FILE
          eval, dom and screenshot accept --wait-for CSS [--state visible|attached|hidden|detached] [--timeout 15000]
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

let overview = `bmux — background browser control

bmux new-session --profile bot --muted       # use result.pane and keep result.id
bmux navigate -t PANE URL
bmux dom -t PANE --selector main --limit 2000
bmux eval -t PANE --wait-for h1 'document.title'
bmux screenshot -t PANE --viewport --output FILE
bmux kill-session -t SESSION --confirm

Existing targets: list-sessions, list-windows -t SESSION, list-panes -t WINDOW
Other actions: new-window, profile list, click, type, key, wait, cdp
PANE accepts %29, gp:6 or gp:6.0. Browser actions leave focus alone.
JSON: ok and result or error. Use --long or BMUX_OUTPUT=long for full records.
bmux COMMAND --help for usage. bmux help all for every command.
`

let notes = {
  'new-session': 'Returns result.id (session) and result.pane. Use navigate to load a URL.',
  'new-window': 'Returns result.id (window) and result.pane. Omit -c to keep the current selection.',
  'list-sessions': 'Includes windowCount. Use list-windows -t SESSION for pages or --long for the complete tree.',
  'list-windows': 'Includes pane IDs, profiles, titles and URLs.',
  wait: 'A selector waits for attachment by default. --ms sleeps for a fixed number of milliseconds. Maximum timeout 60000 ms.',
  dom: 'Reads the first matching element. --limit counts characters and reports truncated. Omit both options to read the whole page.',
  eval: 'Return objects directly. Promises are awaited. Use --file instead of inline JavaScript for longer scripts.',
  screenshot: 'Captures the full page unless --viewport is set.',
  agent: 'Identity is optional by default. Codex and Claude Code in tmux resolve it automatically. Use BMUX_AGENT_TYPE=tmux for other tmux callers.',
}

export let commandHelp = ([command, subcommand]) => {
  if (!command) return overview
  if (command === 'all') return full
  let lines = full.split('\n').map(line => line.replace(/^[A-Za-z]+:\s+/, '').trim())
  let grouped = ['agent', 'profile', 'plugin', 'hooks', 'automation', 'pane', 'extension', 'remote', 'permission', 'record', 'settings', 'download', 'completions']
  let usage = lines.flatMap(line => line.split(' | ')).filter(line =>
    line.split(' ')[0].split('|').includes(command) && (!grouped.includes(command) || !subcommand || line.split(' ')[1]?.split('|').includes(subcommand)))
  if (!usage.length) return `Unknown help topic. Run bmux help all for available commands.\n`
  let details = [Object.hasOwn(notes, command) ? notes[command] : undefined]
  if (['dom', 'eval', 'screenshot'].includes(command)) details.push('Add --wait-for CSS to wait for visibility before reading. Options: --state visible|attached|hidden|detached, --timeout MS (default 15000).')
  if (['list-sessions', 'list-windows', 'list-panes', 'profile', 'new-session', 'new-window', 'new-pane', 'split-window'].includes(command)) details.push('Use --long for full records. Set BMUX_OUTPUT=long to persist, --brief to override.')
  return [...usage.map(line => 'bmux ' + line), ...details.filter(Boolean)].join('\n') + '\n'
}
