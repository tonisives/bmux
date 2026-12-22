import { DEFAULT_AGENT_FEEDBACK } from '../src/shared/agent-feedback'
import { it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { configPath, createConfig, defaultConfigText, parseConfig } from '../src/main/config'
import { isModifierKeyBinding, matchesBinding, shortcutMatchesContext } from '../src/shared/keyboard'

it('loads shortcut follow-ups and validates their actions, keys and timeout', () => {
  let config = (options: string) => parseConfig(`keyboard:
  prefixTimeoutMs: 1700
  shortcuts:
    Cmd+G: { action: switchc -t work, ${options} }
`).keyboard.shortcuts['Cmd+G']
  expect(config('followUp: { t: switchc -t tasks, Ctrl+S: plugin:fixture/go }, timeoutMs: 2000')).toEqual({
    action: 'switchc -t work', followUp: { t: 'switchc -t tasks', 'Ctrl+S': 'plugin:fixture/go' }, timeoutMs: 2000,
  })
  expect(config('followUp: { t: new-tab }')).toMatchObject({ followUp: { t: 'new-window' }, timeoutMs: 1700 })
  expect(() => config('followUp: { t: typo }')).toThrow('Unknown keyboard action')
  expect(() => config('followUp: { t: help, T: help }')).toThrow('Invalid follow-up key')
  expect(() => config('followUp: {}')).toThrow('nonempty mapping')
  expect(() => config('followUp: { t: help }, timeoutMs: 1')).toThrow('timeoutMs')
  expect(() => config('timeoutMs: 2000')).toThrow('requires followUp')
})

it('loads macOS defaults, remaps shortcuts and validates YAML', () => {
  let defaultConfig = parseConfig(defaultConfigText())
  let defaults = defaultConfig.keyboard
  expect(defaultConfig.statusBar).toBe('top')
  expect(defaultConfig.automaticUpdates).toBe(true)
  expect(defaultConfig.showTabCloseButtons).toBe(false)
  expect(defaultConfig.vimEditing).toBe(true)
  expect(defaultConfig.labs).toEqual({ pageMotions: false })
  expect(defaultConfig.searchApps).toEqual({ normal: 'google', private: 'google' })
  expect(defaultConfig.memory).toEqual({ lazyRestore: true, idleUnloadMinutes: 0, agentIdleUnloadMinutes: 0, maxLoadedBackgroundPages: 8 })
  expect(defaultConfig.clickMode).toMatchObject({ enabled: true, doubleTapModifier: 'Option', hintCharacters: 'asgjkqwetyuiopzxvbm' })
  expect(defaults.shortcuts['Cmd+R']).toBe('reload')
  expect(defaults.shortcuts['Cmd+E']).toBe('extensions')
  expect(defaults.shortcuts['Ctrl+E']).toBe('vim-editor')
  expect(defaults.shortcuts['Cmd+Ctrl+Alt+Shift+W']).toBe('sessions')
  expect(defaults.shortcuts['Cmd+T']).toBe('new-window')
  expect(defaults.shortcuts['Cmd+N']).toBe('new-client')
  expect(defaults.shortcuts['Cmd+Shift+N']).toBe('new-private-session')
  expect(parseConfig('keyboard:\n  shortcuts:\n    Cmd+Shift+P: new-private-session\n').keyboard.shortcuts['Cmd+Shift+P']).toBe('new-private-session')
  expect(defaults.shortcuts['Cmd+W']).toBe('close-window')
  expect(defaults.shortcuts['CmdOrCtrl+Shift+T']).toBe('reopen-closed')
  expect(defaults.shortcuts['CmdOrCtrl+F']).toBe('find')
  expect(defaults.shortcuts.n).toEqual({ action: 'find-next', when: 'pane-not-editing' })
  expect(defaults.shortcuts['Shift+N']).toEqual({ action: 'find-previous', when: 'pane-not-editing' })
  expect(defaults.shortcuts['CmdOrCtrl+Shift+.']).toBe('toggle-window-pin')
  expect(defaults.shortcuts['Cmd+,']).toBe('window-history-back')
  expect(defaults.shortcuts['Cmd+.']).toBe('window-history-forward')
  expect(defaults.shortcuts['Cmd+Shift+,']).toBe('settings')
  expect(matchesBinding('CmdOrCtrl+.', { key: '.', meta: true }, 'darwin')).toBe(true)
  expect(matchesBinding('CmdOrCtrl+.', { key: '.', control: true }, 'linux')).toBe(true)
  expect(matchesBinding('CmdOrCtrl+.', { key: '.', control: true }, 'win32')).toBe(true)
  expect(matchesBinding('CmdOrCtrl+.', { key: '>', code: 'Period', meta: true, shift: true }, 'darwin')).toBe(false)
  expect(parseConfig('keyboard:\n  shortcuts:\n    "CmdOrCtrl+.": null\n    "Ctrl+P": toggle-window-pin\n').keyboard.shortcuts['Ctrl+P']).toBe('toggle-window-pin')
  expect(defaults.shortcuts['Cmd+1']).toBe('select-window-1')
  expect(defaults.shortcuts['Cmd+9']).toBe('select-window-9')
  expect(defaults.shortcuts['Cmd+ShiftRight']).toBe('move-window-right')
  expect(defaults.shortcuts['Cmd+ShiftLeft']).toBe('move-window-left')
  expect(defaults.shortcuts['Cmd+Z']).toEqual({ action: 'toggle-pane-zoom', when: 'pane-not-editing' })
  expect(defaults.shortcuts.Tab).toEqual({ action: 'next-window', when: 'pane-not-editing' })
  expect(defaults.shortcuts['Shift+Tab']).toEqual({ action: 'previous-window', when: 'pane-not-editing' })
  for (let binding of [defaults.shortcuts.Tab, defaults.shortcuts['Shift+Tab']]) {
    expect(shortcutMatchesContext(binding, true, false)).toBe(true)
    expect(shortcutMatchesContext(binding, true, true)).toBe(false)
  }
  expect(defaults.prefixBindings["'"]).toBe('select-window')
  expect(parseConfig('keyboard:\n  prefixBindings:\n    g: select-window\n').keyboard.prefixBindings.g).toBe('select-window')
  expect(defaults.prefixBindings['1']).toBe('select-window-1')
  expect(defaults.prefixBindings['9']).toBe('select-window-9')
  expect(defaults.prefixBindings['!']).toBe('break-pane')
  expect(defaults.prefixBindings['.']).toBe('move-window')
  expect(defaults.prefixBindings.E).toBe('renumber-windows')
  expect(defaults.prefixBindings.z).toBe('toggle-pane-zoom')
  expect(parseConfig('keyboard:\n  prefixBindings:\n    q: close-pane\n').keyboard.prefixBindings.q).toBe('close-pane')
  let custom = parseConfig('keyboard:\n  prefix: Ctrl+A\n  shortcuts:\n    cmd+r: hard-reload\n    Cmd+T: null\n  prefixBindings:\n    c: sessions\n').keyboard
  expect(custom.prefix).toBe('Ctrl+A')
  expect(custom.shortcuts['Cmd+R']).toBeUndefined()
  expect(custom.shortcuts['cmd+r']).toBe('hard-reload')
  expect(custom.shortcuts['Cmd+T']).toBeUndefined()
  expect(custom.prefixBindings.c).toBe('sessions')
  let aliases = parseConfig('keyboard:\n  shortcuts:\n    Cmd+Z: toggle-pane-zoom\n  prefixBindings:\n    z: toggle-pane-zoom\n').keyboard
  expect(aliases.shortcuts['Cmd+Z']).toBe('toggle-pane-zoom')
  expect(aliases.prefixBindings.z).toBe('toggle-pane-zoom')
  expect(matchesBinding('Cmd+Shift+[', { key: '{', code: 'BracketLeft', meta: true, shift: true })).toBe(true)
  expect(matchesBinding('Cmd+Shift+\\', { key: '|', code: 'Backslash', meta: true, shift: true })).toBe(true)
  expect(matchesBinding('Cmd+Ctrl+Alt+Shift+W', { key: 'w', meta: true, control: true, alt: true, shift: true })).toBe(true)
  expect(matchesBinding('Cmd+R', { key: 'r', meta: true, shift: true })).toBe(false)
  expect(isModifierKeyBinding('Cmd+ShiftLeft')).toBe(true)
  expect(matchesBinding('Cmd+ShiftLeft', { key: 'Shift', code: 'ShiftLeft', meta: true, shift: true })).toBe(true)
  expect(matchesBinding('Cmd+ShiftLeft', { key: 'Shift', code: 'ShiftRight', meta: true, shift: true })).toBe(false)
  expect(matchesBinding('Cmd+ShiftRight', { key: 'Shift', code: 'ShiftRight', meta: true, shift: true })).toBe(true)
  expect(matchesBinding('CmdOrCtrl+F', { key: 'f', meta: true }, 'darwin')).toBe(true)
  expect(matchesBinding('CmdOrCtrl+F', { key: 'f', control: true }, 'linux')).toBe(true)
  expect(matchesBinding('CmdOrCtrl+F', { key: 'f', control: true }, 'win32')).toBe(true)
  expect(matchesBinding('CmdOrCtrl+F', { key: 'f', meta: true }, 'linux')).toBe(false)
  expect(matchesBinding('CmdOrCtrl+Shift+T', { key: 'T', meta: true, shift: true }, 'darwin')).toBe(true)
  expect(matchesBinding('CmdOrCtrl+Shift+T', { key: 'T', control: true, shift: true }, 'linux')).toBe(true)
  expect(matchesBinding('CmdOrCtrl+Shift+T', { key: 'T', control: true, shift: true }, 'win32')).toBe(true)
  expect(() => parseConfig('keyboard:\n  shortcuts: [')).toThrow('Invalid YAML')
  expect(() => parseConfig('keyboard:\n  shortcuts:\n    Cmd+R: typo')).toThrow('Unknown keyboard action')
  expect(() => parseConfig('keyboard:\n  prefixTimeoutMs: 0')).toThrow('prefixTimeoutMs')
  expect(parseConfig('statusBar: bottom\nkeyboard: {}\n').statusBar).toBe('bottom')
  expect(() => parseConfig('statusBar: left\nkeyboard: {}\n')).toThrow('statusBar must be top or bottom')
  expect(parseConfig('showTabCloseButtons: true\nkeyboard: {}\n').showTabCloseButtons).toBe(true)
  expect(() => parseConfig('showTabCloseButtons: yes\nkeyboard: {}\n')).toThrow('showTabCloseButtons must be true or false')
  expect(parseConfig('keyboard: {}\n').sound).toBe('allow')
  expect(parseConfig('sound: ask\nkeyboard: {}\n').sound).toBe('ask')
  expect(() => parseConfig('sound: off\nkeyboard: {}\n')).toThrow('sound must be allow or ask')
  expect(parseConfig('keyboard: {}\n').vimEditing).toBe(true)
  expect(parseConfig('vimEditing: false\nkeyboard: {}\n').vimEditing).toBe(false)
  expect(() => parseConfig('vimEditing: yes\nkeyboard: {}\n')).toThrow('vimEditing must be true or false')
  expect(parseConfig('labs:\n  pageMotions: true\nkeyboard: {}\n').labs).toEqual({ pageMotions: true })
  expect(() => parseConfig('labs:\n  pageMotions: yes\nkeyboard: {}\n')).toThrow('labs.pageMotions must be true or false')
  expect(parseConfig('memory:\n  lazyRestore: false\n  idleUnloadMinutes: 30\nkeyboard: {}\n').memory).toEqual({ lazyRestore: false, idleUnloadMinutes: 30, agentIdleUnloadMinutes: 0, maxLoadedBackgroundPages: 8 })
  expect(parseConfig('memory:\n  maxLoadedBackgroundPages: 4\nkeyboard: {}\n').memory.maxLoadedBackgroundPages).toBe(4)
  expect(parseConfig('memory:\n  maxLoadedBackgroundPages: 0\nkeyboard: {}\n').memory.maxLoadedBackgroundPages).toBe(0)
  for (let value of [-1, 257, 1.5, 'four']) expect(() => parseConfig(`memory:\n  maxLoadedBackgroundPages: ${value}\nkeyboard: {}\n`)).toThrow('memory.maxLoadedBackgroundPages')
  expect(() => parseConfig('memory:\n  idleUnloadMinutes: -1\nkeyboard: {}\n')).toThrow('memory.idleUnloadMinutes')
  expect(parseConfig('memory:\n  agentIdleUnloadMinutes: 5\nkeyboard: {}\n').memory.agentIdleUnloadMinutes).toBe(5)
  expect(() => parseConfig('memory:\n  agentIdleUnloadMinutes: 1441\nkeyboard: {}\n')).toThrow('memory.agentIdleUnloadMinutes')
  expect(() => parseConfig('memory:\n  unknown: true\nkeyboard: {}\n')).toThrow('Unknown memory setting')
  expect(parseConfig('searchApps:\n  normal: duckduckgo\n  private: brave\nkeyboard: {}\n').searchApps).toEqual({ normal: 'duckduckgo', private: 'brave' })
  expect(() => parseConfig('searchApps:\n  private: unknown\nkeyboard: {}\n')).toThrow('Invalid search app')
})

it('persists the automatic update preference without changing unrelated settings', () => {
  expect(parseConfig('keyboard: {}\n').automaticUpdates).toBe(true)
  expect(() => parseConfig('automaticUpdates: yes\nkeyboard: {}\n')).toThrow('automaticUpdates must be true or false')
  let directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bmux-update-config-'))
  let file = path.join(directory, 'config.yaml')
  fs.writeFileSync(file, '# keep comment\nkeyboard:\n  prefix: Ctrl+A\n')
  let config = createConfig(file, () => undefined)
  try {
    config.update(['automaticUpdates'], false)
    expect(config.automaticUpdates).toBe(false)
    expect(config.keyboard.prefix).toBe('Ctrl+A')
    expect(fs.readFileSync(file, 'utf8')).toContain('# keep comment')
    config.reload()
    expect(config.automaticUpdates).toBe(false)
  } finally { config.close(); fs.rmSync(directory, { recursive: true, force: true }) }
})

it('parses and validates click mode settings', () => {
  let clickMode = parseConfig('clickMode:\n  enabled: false\n  doubleTapModifier: Command\n  hintCharacters: asfg12\n  showInput: false\n  fontSize: 16\n  opacity: 0.75\n  backgroundColor: "#112233"\n  textColor: "#abcdef"\nkeyboard: {}\n').clickMode
  expect(clickMode).toEqual({ enabled: false, doubleTapModifier: 'Command', hintCharacters: 'asfg12', showInput: false, fontSize: 16, opacity: .75, backgroundColor: '#112233', textColor: '#abcdef' })
  expect(parseConfig('clickMode:\n  doubleTapModifier: null\nkeyboard: {}\n').clickMode.doubleTapModifier).toBeNull()
  for (let setting of ['hintCharacters: asdr', 'hintCharacters: aa', 'fontSize: 25', 'opacity: 0.1', 'backgroundColor: red', 'doubleTapModifier: Alt']) expect(() => parseConfig(`clickMode:\n  ${setting}\nkeyboard: {}\n`)).toThrow('clickMode')
})
it('preserves existing files and the last valid configuration when an edit is invalid', () => {
  let directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bmux-config-'))
  let file = path.join(directory, 'config.yaml')
  fs.writeFileSync(file, '# keep comment\nkeyboard:\n  prefix: Ctrl+A\n')
  let config = createConfig(file, () => undefined)
  try {
    expect(config.keyboard.prefix).toBe('Ctrl+A')
    config.setPrefix('Ctrl+X')
    expect(fs.readFileSync(file, 'utf8')).toContain('# keep comment')
    expect(config.keyboard.prefix).toBe('Ctrl+X')
    fs.writeFileSync(file, 'keyboard: [invalid')
    config.reload()
    expect(config.error).toBeTruthy()
    expect(config.keyboard.prefix).toBe('Ctrl+X')
    expect(() => config.setPrefix('Ctrl+B')).toThrow('Fix invalid YAML')
  } finally { config.close(); fs.rmSync(directory, { recursive: true, force: true }) }
})

it('validates accessibility preferences and keeps settings atomic on invalid edits', () => {
  expect(parseConfig('accessibility: true\nkeyboard: {}\n').accessibility).toBe(true)
  expect(parseConfig('keyboard: {}\n').accessibility).toBe(false)
  expect(() => parseConfig('accessibility: yes\nkeyboard: {}\n')).toThrow('accessibility must be true or false')
  let directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bmux-accessibility-'))
  let file = path.join(directory, 'config.yaml')
  fs.writeFileSync(file, 'accessibility: true\nkeyboard:\n  prefix: Ctrl+2\n')
  let config = createConfig(file, () => undefined)
  try {
    fs.writeFileSync(file, 'accessibility: invalid\nkeyboard:\n  prefix: Ctrl+X\n')
    config.reload()
    expect(config.error).toBeTruthy()
    expect(config.accessibility).toBe(true)
    expect(config.keyboard.prefix).toBe('Ctrl+2')
  } finally { config.close(); fs.rmSync(directory, { recursive: true, force: true }) }
})

it('moves the previous config into the bmux config directory', () => {
  let root = fs.mkdtempSync(path.join(os.tmpdir(), 'bmux-config-path-'))
  let previousEnvironment = {
    BMUX_CONFIG: process.env.BMUX_CONFIG,
    BROWMUX_CONFIG: process.env.BROWMUX_CONFIG,
    BMUX_DATA_DIR: process.env.BMUX_DATA_DIR,
    BROWMUX_DATA_DIR: process.env.BROWMUX_DATA_DIR,
    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
  }
  delete process.env.BMUX_CONFIG
  delete process.env.BROWMUX_CONFIG
  delete process.env.BMUX_DATA_DIR
  delete process.env.BROWMUX_DATA_DIR
  process.env.XDG_CONFIG_HOME = root
  let legacy = path.join(root, 'browmux', 'config.yaml')
  fs.mkdirSync(path.dirname(legacy), { recursive: true })
  fs.writeFileSync(legacy, 'keyboard:\n  prefix: Ctrl+A\n')
  try {
    let current = configPath(path.join(root, 'data'))
    expect(current).toBe(path.join(root, 'bmux', 'config.yaml'))
    expect(fs.readFileSync(current, 'utf8')).toContain('Ctrl+A')
    expect(fs.existsSync(legacy)).toBe(false)
  } finally {
    for (let [key, value] of Object.entries(previousEnvironment)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    fs.rmSync(root, { recursive: true, force: true })
  }
})

it('merges legacy tab actions into window actions and overrides history defaults', () => {
  let config = parseConfig('keyboard:\n  shortcuts:\n    "Command+[": previous-window\n    "Cmd+]": next-window\n    "Ctrl+Tab": next-tab\n    "Cmd+T": new-tab\n    "Cmd+W": close-tab\n  prefixBindings:\n    p: previous-tab\n').keyboard
  expect(config.shortcuts['Cmd+[']).toBeUndefined()
  expect(config.shortcuts['Command+[']).toBe('previous-window')
  expect(config.shortcuts['Cmd+]']).toBe('next-window')
  expect(config.shortcuts['Ctrl+Tab']).toBe('next-window')
  expect(config.shortcuts['Cmd+T']).toBe('new-window')
  expect(config.shortcuts['Cmd+W']).toBe('close-window')
  expect(config.prefixBindings.p).toBe('previous-window')
  expect(defaultConfigText()).not.toMatch(/(?:new|close|next|previous)-tab/)
})

it('accepts conditional shortcuts while preserving legacy bindings and validating contexts', () => {
  let config = parseConfig('keyboard:\n  shortcuts:\n    Command+R: { action: new-tab, when: pane-not-editing }\n    Cmd+Z: { action: toggle-pane-zoom }\n    Cmd+T: null\n').keyboard
  expect(config.shortcuts['Cmd+R']).toBeUndefined()
  expect(config.shortcuts['Command+R']).toEqual({ action: 'new-window', when: 'pane-not-editing' })
  expect(config.shortcuts['Cmd+Z']).toEqual({ action: 'toggle-pane-zoom' })
  expect(config.shortcuts['Cmd+T']).toBeUndefined()
  expect(config.shortcuts['Cmd+W']).toBe('close-window')
  for (let binding of ['{ action: reload, when: typo }', '{ action: reload, when: null }', '{ action: typo }', '{ when: always }', '{ action: reload, extra: true }', '[]']) expect(() => parseConfig(`keyboard:\n  shortcuts:\n    Cmd+Z: ${binding}\n`)).toThrow()
  expect(() => parseConfig('keyboard:\n  prefixBindings:\n    z: { action: toggle-pane-zoom, when: pane-not-editing }\n')).toThrow()
  let binding = config.shortcuts['Command+R']
  expect(shortcutMatchesContext(binding, true, false)).toBe(true)
  for (let editing of [true, undefined]) expect(shortcutMatchesContext(binding, true, editing)).toBe(false)
  expect(shortcutMatchesContext(binding, false, false)).toBe(false)
  expect(shortcutMatchesContext('reload', false, undefined)).toBe(true)
  expect(shortcutMatchesContext({ action: 'reload', when: 'always' }, false, true)).toBe(true)
})

it('accepts a shortcut that closes a floating pane before its window', () => {
  expect(parseConfig('keyboard:\n  shortcuts:\n    Cmd+W: close-pane-or-window\n').keyboard.shortcuts['Cmd+W']).toBe('close-pane-or-window')
})

it('parses page scrolling actions and two letter sequences', () => {
  let keyboard = parseConfig('keyboard:\n  shortcuts:\n    j: { action: scroll-down, when: pane-not-editing }\n    Shift+G: { action: scroll-bottom, when: pane-not-editing }\n  sequences:\n    gg: { action: scroll-top, when: pane-not-editing }\n').keyboard
  expect(keyboard.shortcuts.j).toEqual({ action: 'scroll-down', when: 'pane-not-editing' })
  expect(keyboard.shortcuts['Shift+G']).toEqual({ action: 'scroll-bottom', when: 'pane-not-editing' })
  expect(keyboard.sequences.gg).toEqual({ action: 'scroll-top', when: 'pane-not-editing' })
  expect(() => parseConfig('keyboard:\n  sequences:\n    g: scroll-top\n')).toThrow('Invalid key sequence')
  expect(() => parseConfig('keyboard:\n  sequences:\n    ggg: scroll-top\n')).toThrow('Invalid key sequence')
  expect(() => parseConfig('keyboard:\n  sequences:\n    gg: typo\n')).toThrow('Unknown keyboard action')
})

it('redirects saved Browser tools shortcuts to Plugins without rewriting the config', () => {
  let config = parseConfig('keyboard:\n  shortcuts:\n    Cmd+Alt+D: browser-tools\n  prefixBindings:\n    t: browser-tools\n')
  expect(config.keyboard.shortcuts['Cmd+Alt+D']).toBe('plugins')
  expect(config.keyboard.prefixBindings.t).toBe('plugins')
})

it('keeps the optional dark mode address button disabled by default and validates saved choices', () => {
  expect(parseConfig('keyboard: {}').showDarkModeButton).toBe(false)
  expect(parseConfig('keyboard: {}\nshowDarkModeButton: true').showDarkModeButton).toBe(true)
  expect(() => parseConfig('keyboard: {}\nshowDarkModeButton: yes')).toThrow('showDarkModeButton must be true or false')
})

it('build ID is opt-in and accepts only a boolean', () => {
  expect(parseConfig('keyboard: {}').showBuildId).toBe(false)
  expect(parseConfig('keyboard: {}\nshowBuildId: true').showBuildId).toBe(true)
  expect(() => parseConfig('keyboard: {}\nshowBuildId: yes')).toThrow('showBuildId must be true or false')
})

it('supports modified prefix bindings without losing literal punctuation or shifted letters', async () => {
  let { prefixAction } = await import('../src/shared/keyboard')
  let keyboard = parseConfig('keyboard:\n  prefixBindings:\n    alt+1: layout-even-vertical\n    Alt+2: null\n    E: renumber-windows\n').keyboard
  expect(prefixAction(keyboard.prefixBindings, { key: '¡', code: 'Digit1', alt: true })).toBe('layout-even-vertical')
  expect(prefixAction(keyboard.prefixBindings, { key: '1', code: 'Digit1' })).toBe('select-window-1')
  expect(prefixAction(keyboard.prefixBindings, { key: '2', code: 'Digit2', alt: true })).toBeUndefined()
  expect(prefixAction(keyboard.prefixBindings, { key: '_', code: 'Minus', shift: true })).toBe('maximize-pane-height')
  expect(prefixAction(keyboard.prefixBindings, { key: '|', code: 'Backslash', shift: true })).toBe('maximize-pane-width')
  expect(prefixAction(keyboard.prefixBindings, { key: 'E', shift: true })).toBe('renumber-windows')
  expect(prefixAction(keyboard.prefixBindings, { key: '=', control: true })).toBeUndefined()
})


it('validates cursor settings and atomically saves multiple fields while preserving user edits', () => {
  expect(parseConfig('keyboard: {}').agentFeedback).toEqual(DEFAULT_AGENT_FEEDBACK)
  expect(parseConfig('keyboard: {}\nagentFeedback: {color: profile}').agentFeedback.color).toBe('profile')
  expect(parseConfig('keyboard: {}\nagentFeedback: {color: "#ABCDEF", cursorHideMs: 0, inputUnlockMs: 0, actionDelayMinMs: 0, actionDelayMaxMs: 0}').agentFeedback).toMatchObject({ color: '#abcdef', cursorHideMs: 0, inputUnlockMs: 0, actionDelayMaxMs: 0 })
  for (let settings of ['cursorSize: 0', 'color: pink', 'haloDurationMs: -1', 'trailWidth: 1.5', 'unknown: 1', 'inputUnlockMs: 600001', 'actionDelayMinMs: 1300']) expect(() => parseConfig(`keyboard: {}\nagentFeedback: {${settings}}`)).toThrow()
  let directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bmux-feedback-config-')), file = path.join(directory, 'config.yaml')
  fs.writeFileSync(file, '# keep comment\nkeyboard: {prefix: Ctrl+A}\nagentFeedback: {actionDelayMinMs: 2000, actionDelayMaxMs: 3000}\n')
  let config = createConfig(file, () => undefined)
  try {
    config.updateMany([[['agentFeedback', 'actionDelayMinMs'], 100], [['agentFeedback', 'actionDelayMaxMs'], 200]])
    expect(config.agentFeedback).toMatchObject({ actionDelayMinMs: 100, actionDelayMaxMs: 200 })
    expect(config.keyboard.prefix).toBe('Ctrl+A')
    let saved = fs.readFileSync(file, 'utf8')
    expect(saved).toContain('# keep comment')
    expect(() => config.updateMany([[['agentFeedback', 'actionDelayMinMs'], 400]])).toThrow('Maximum action pause')
    expect(fs.readFileSync(file, 'utf8')).toBe(saved)
  } finally { config.close(); fs.rmSync(directory, { recursive: true, force: true }) }
})

it('defaults to natural scrolling and validates partial live settings', () => {
  let defaults = { enabled: true, randomize: true, overshoot: true }
  expect(parseConfig('keyboard: {}').scrolling).toEqual(defaults)
  expect(parseConfig(defaultConfigText()).scrolling).toEqual(defaults)
  expect(parseConfig('keyboard: {}\nscrolling: {randomize: false}').scrolling).toEqual({ ...defaults, randomize: false })
  for (let value of ['false', '[]', '{speed: 1}', '{enabled: 1}', '{overshoot: sometimes}']) expect(() => parseConfig(`keyboard: {}\nscrolling: ${value}`)).toThrow(/scrolling/)
  let directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bmux-scrolling-')), file = path.join(directory, 'config.yaml')
  let config = createConfig(file, () => {})
  try {
    config.update(['scrolling', 'enabled'], false)
    expect(config.scrolling).toEqual({ ...defaults, enabled: false })
    expect(() => config.update(['scrolling', 'enabled'], 'yes')).toThrow(/scrolling.enabled/)
    expect(config.scrolling.enabled).toBe(false)
  } finally { config.close(); fs.rmSync(directory, { recursive: true, force: true }) }
})
