export let parseBrowseRecording = (value: unknown) => {
  if (value === undefined) return { enabled: true, manual: true }
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.entries(value).some(([key, item]) => !['enabled', 'manual'].includes(key) || typeof item !== 'boolean')) throw new Error('Invalid browsing recording settings')
  return { enabled: true, manual: true, ...value as { enabled?: boolean; manual?: boolean } }
}
import { DEFAULT_SCROLLING, parseScrolling } from '../shared/scrolling'
import type { ScrollingSettings } from '../shared/scrolling'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { parseDocument, stringify } from 'yaml'
import { DEFAULT_KEYBOARD, KEY_ACTIONS, normalizeKeyAction, parseBinding, switchClientAction } from '../shared/keyboard'
import type { KeyboardConfig } from '../shared/keyboard'
import type { MemorySettings, SoundSetting, StatusBarPosition } from '../shared/types'
import { pluginBinding } from '../shared/plugins'
import type { PluginSettings } from '../shared/plugins'
import { parseBrowserSettings } from './browser-config'
import { DEFAULT_BROWSER } from '../shared/browser-tools'
import type { BrowserSettings } from '../shared/browser-tools'
import { DEFAULT_AUTOMATION, parseAutomationSettings } from '../shared/automation'
import type { AutomationSettings } from '../shared/automation'
import { DEFAULT_CLICK_MODE, usableHintCharacters } from '../shared/click-mode'
import type { ClickModeSettings, DoubleTapModifier } from '../shared/click-mode'
import { DEFAULT_SEARCH_APPS, SEARCH_APPS } from '../shared/search-app'
import type { SearchApps } from '../shared/search-app'
import { DEFAULT_AGENT_FEEDBACK, parseAgentFeedback } from '../shared/agent-feedback'
import type { AgentFeedbackSettings } from '../shared/agent-feedback'
import { DEFAULT_REMOTE_PREVIEWS, parseRemotePreviews } from '../shared/remote-preview-settings'
import type { RemotePreviewSettings } from '../shared/remote-preview-settings'

let parseShortcutAction = (value: unknown, key: string) => {
  let action = typeof value === 'string' ? normalizeKeyAction(value) : undefined
  if (!action || !KEY_ACTIONS.has(action) && !switchClientAction(action) && !pluginBinding(action)) throw new Error(`Unknown keyboard action for ${key}`)
  return action
}

let parseFollowUp = (value: unknown, shortcut: string) => {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length) throw new Error(`followUp for ${shortcut} must be a nonempty mapping`)
  let canonicalKeys = new Set<string>()
  return Object.fromEntries(Object.entries(value).map(([key, action]) => {
    let binding = parseBinding(key), canonical = JSON.stringify(binding)
    if (['shiftleft', 'shiftright'].includes(binding.key) || canonicalKeys.has(canonical)) throw new Error(`Invalid follow-up key for ${shortcut}: ${key}`)
    canonicalKeys.add(canonical)
    return [key, parseShortcutAction(action, `${shortcut} then ${key}`)]
  }))
}

export let DEFAULT_MEMORY: MemorySettings = { lazyRestore: true, idleUnloadMinutes: 0, agentIdleUnloadMinutes: 0, maxLoadedBackgroundPages: 8 }
type Settings = { browseRecording: { enabled: boolean; manual: boolean }; scrolling: ScrollingSettings; remotePreviews: RemotePreviewSettings; agentFeedback: AgentFeedbackSettings; automaticUpdates: boolean; keyboard: KeyboardConfig; clickMode: ClickModeSettings; accessibility: boolean; statusBar: StatusBarPosition; showBuildId: boolean; showTabCloseButtons: boolean; sound: SoundSetting; showDarkModeButton: boolean; vimEditing: boolean; labs: { pageMotions: boolean }; searchApps: SearchApps; memory: MemorySettings; browser: BrowserSettings; plugins: PluginSettings; automation: AutomationSettings }

export let configPath = (dataDirectory: string) => {
  let configured = process.env.BMUX_CONFIG ?? process.env.BROWMUX_CONFIG
  if (configured) return configured
  if (process.env.BMUX_DATA_DIR ?? process.env.BROWMUX_DATA_DIR) return path.join(dataDirectory, 'config.yaml')
  let root = process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config')
  let current = path.join(root, 'bmux', 'config.yaml')
  let legacy = path.join(root, 'browmux', 'config.yaml')
  if (!fs.existsSync(current) && fs.existsSync(legacy)) {
    fs.mkdirSync(path.dirname(current), { recursive: true })
    fs.renameSync(legacy, current)
  }
  return current
}
export let defaultConfigText = (prefix = DEFAULT_KEYBOARD.prefix) => '# bmux settings. Changes reload automatically.\n# Set statusBar to top or bottom.\n# Set showTabCloseButtons to true to show close buttons on status windows.\n# Set a shortcut or prefix binding to null to disable it.\n# Cmd+C/V/X/A/Z and other standard editing keys use the native Edit menu.\n' + stringify({ scrolling: DEFAULT_SCROLLING, remotePreviews: DEFAULT_REMOTE_PREVIEWS, automaticUpdates: true, statusBar: 'top', showBuildId: false, showTabCloseButtons: false, sound: 'allow', showDarkModeButton: false, vimEditing: true, accessibility: false, searchApps: DEFAULT_SEARCH_APPS, memory: DEFAULT_MEMORY, agentFeedback: DEFAULT_AGENT_FEEDBACK, automation: DEFAULT_AUTOMATION, clickMode: DEFAULT_CLICK_MODE, keyboard: { ...DEFAULT_KEYBOARD, prefix } })
let parseSearchApps = (value: unknown): SearchApps => {
  if (value === undefined) return { ...DEFAULT_SEARCH_APPS }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('searchApps must be a mapping')
  let raw = value as Record<string, unknown>
  for (let key of Object.keys(raw)) if (!['normal', 'private'].includes(key)) throw new Error(`Unknown search app setting: ${key}`)
  for (let key of ['normal', 'private'] as const) if (raw[key] !== undefined && !SEARCH_APPS.includes(raw[key] as SearchApps[typeof key])) throw new Error(`Invalid search app for ${key} sessions`)
  return { normal: raw.normal as SearchApps['normal'] ?? 'google', private: raw.private as SearchApps['private'] ?? 'google' }
}
let parseMemory = (value: unknown): MemorySettings => {
  if (value === undefined) return { ...DEFAULT_MEMORY }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('memory must be a mapping')
  let raw = value as Record<string, unknown>
  for (let key of Object.keys(raw)) if (!['lazyRestore', 'idleUnloadMinutes', 'agentIdleUnloadMinutes', 'maxLoadedBackgroundPages'].includes(key)) throw new Error(`Unknown memory setting: ${key}`)
  if (raw.lazyRestore !== undefined && typeof raw.lazyRestore !== 'boolean') throw new Error('memory.lazyRestore must be true or false')
  for (let key of ['idleUnloadMinutes', 'agentIdleUnloadMinutes'] as const) if (raw[key] !== undefined && (!Number.isInteger(raw[key]) || Number(raw[key]) < 0 || Number(raw[key]) > 1440)) throw new Error(`memory.${key} must be an integer from 0 to 1440`)
  if (raw.maxLoadedBackgroundPages !== undefined && (!Number.isInteger(raw.maxLoadedBackgroundPages) || Number(raw.maxLoadedBackgroundPages) < 0 || Number(raw.maxLoadedBackgroundPages) > 256)) throw new Error('memory.maxLoadedBackgroundPages must be an integer from 0 to 256')
  return { lazyRestore: raw.lazyRestore === undefined ? true : raw.lazyRestore as boolean, idleUnloadMinutes: raw.idleUnloadMinutes === undefined ? 0 : raw.idleUnloadMinutes as number, agentIdleUnloadMinutes: raw.agentIdleUnloadMinutes === undefined ? 0 : raw.agentIdleUnloadMinutes as number, maxLoadedBackgroundPages: raw.maxLoadedBackgroundPages === undefined ? DEFAULT_MEMORY.maxLoadedBackgroundPages : raw.maxLoadedBackgroundPages as number }
}
let parseClickMode = (value: unknown): ClickModeSettings => {
  if (value === undefined) return structuredClone(DEFAULT_CLICK_MODE)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('clickMode must be a mapping')
  let raw = value as Record<string, unknown>
  let allowed = new Set(['enabled', 'doubleTapModifier', 'hintCharacters', 'showInput', 'fontSize', 'opacity', 'backgroundColor', 'textColor'])
  for (let key of Object.keys(raw)) if (!allowed.has(key)) throw new Error(`Unknown clickMode setting: ${key}`)
  let result = structuredClone(DEFAULT_CLICK_MODE)
  if (raw.enabled !== undefined) { if (typeof raw.enabled !== 'boolean') throw new Error('clickMode.enabled must be true or false'); result.enabled = raw.enabled }
  if (raw.doubleTapModifier !== undefined) {
    if (raw.doubleTapModifier !== null && !['Option', 'Command', 'Control', 'Shift', 'Escape'].includes(String(raw.doubleTapModifier))) throw new Error('clickMode.doubleTapModifier must be Option, Command, Control, Shift, Escape, or null')
    result.doubleTapModifier = raw.doubleTapModifier as DoubleTapModifier
  }
  if (raw.hintCharacters !== undefined) {
    if (typeof raw.hintCharacters !== 'string' || !/^[a-z\d]+$/i.test(raw.hintCharacters) || new Set(raw.hintCharacters.toLowerCase()).size !== raw.hintCharacters.length || /[rcdn]/i.test(raw.hintCharacters) || usableHintCharacters(raw.hintCharacters).length < 2) throw new Error('clickMode.hintCharacters must contain at least two usable unique ASCII letters or digits and cannot contain r, c, d, or n')
    result.hintCharacters = raw.hintCharacters.toLowerCase()
  }
  if (raw.showInput !== undefined) { if (typeof raw.showInput !== 'boolean') throw new Error('clickMode.showInput must be true or false'); result.showInput = raw.showInput }
  if (raw.fontSize !== undefined) { if (!Number.isInteger(raw.fontSize) || Number(raw.fontSize) < 8 || Number(raw.fontSize) > 24) throw new Error('clickMode.fontSize must be an integer from 8 to 24'); result.fontSize = Number(raw.fontSize) }
  if (raw.opacity !== undefined) { if (typeof raw.opacity !== 'number' || raw.opacity < .5 || raw.opacity > 1) throw new Error('clickMode.opacity must be between 0.5 and 1'); result.opacity = raw.opacity }
  for (let key of ['backgroundColor', 'textColor'] as const) if (raw[key] !== undefined) { if (typeof raw[key] !== 'string' || !/^#[\da-f]{6}$/i.test(raw[key])) throw new Error(`clickMode.${key} must be a six-digit hex color`); result[key] = raw[key].toLowerCase() }
  return result
}
export let parseConfig = (text: string): Settings => {
  let document = parseDocument(text)
  if (document.errors.length) throw new Error('Invalid YAML in keyboard configuration')
  let value = document.toJS({ maxAliasCount: 30 })
  if (!value || typeof value !== 'object' || Array.isArray(value) || !value.keyboard || typeof value.keyboard !== 'object' || Array.isArray(value.keyboard)) throw new Error('Configuration must contain a keyboard mapping')
  if (value.accessibility !== undefined && typeof value.accessibility !== 'boolean') throw new Error('accessibility must be true or false')
  if (value.statusBar !== undefined && value.statusBar !== 'top' && value.statusBar !== 'bottom') throw new Error('statusBar must be top or bottom')
  if (value.showDarkModeButton !== undefined && typeof value.showDarkModeButton !== 'boolean') throw new Error('showDarkModeButton must be true or false')
  if (value.showBuildId !== undefined && typeof value.showBuildId !== 'boolean') throw new Error('showBuildId must be true or false')
  if (value.showTabCloseButtons !== undefined && typeof value.showTabCloseButtons !== 'boolean') throw new Error('showTabCloseButtons must be true or false')
  if (value.sound !== undefined && value.sound !== 'allow' && value.sound !== 'ask') throw new Error('sound must be allow or ask')
  if (value.vimEditing !== undefined && typeof value.vimEditing !== 'boolean') throw new Error('vimEditing must be true or false')
  if (value.labs !== undefined && (!value.labs || typeof value.labs !== 'object' || Array.isArray(value.labs))) throw new Error('labs must be a mapping')
  if (value.labs?.pageMotions !== undefined && typeof value.labs.pageMotions !== 'boolean') throw new Error('labs.pageMotions must be true or false')
  if (value.automaticUpdates !== undefined && typeof value.automaticUpdates !== 'boolean') throw new Error('automaticUpdates must be true or false')
  let keyboard = value.keyboard
  for (let key of Object.keys(keyboard)) if (!['prefix', 'prefixTimeoutMs', 'shortcuts', 'sequences', 'prefixBindings', 'keyTables'].includes(key)) throw new Error(`Unknown keyboard setting: ${key}`)
  let result = structuredClone(DEFAULT_KEYBOARD)
  if (keyboard.prefix !== undefined) {
    if (typeof keyboard.prefix !== 'string') throw new Error('keyboard.prefix must be a key combination')
    parseBinding(keyboard.prefix); result.prefix = keyboard.prefix
  }
  if (keyboard.prefixTimeoutMs !== undefined) {
    if (!Number.isInteger(keyboard.prefixTimeoutMs) || keyboard.prefixTimeoutMs < 250 || keyboard.prefixTimeoutMs > 10000) throw new Error('prefixTimeoutMs must be between 250 and 10000')
    result.prefixTimeoutMs = keyboard.prefixTimeoutMs
  }
  for (let field of ['shortcuts', 'prefixBindings'] as const) {
    let bindings = keyboard[field]
    if (bindings === undefined) continue
    if (!bindings || typeof bindings !== 'object' || Array.isArray(bindings)) throw new Error(`${field} must be a mapping`)
    for (let [key, action] of Object.entries(bindings)) {
      if (field === 'shortcuts') {
        let canonical = JSON.stringify(parseBinding(key))
        for (let prior of Object.keys(result.shortcuts)) if (JSON.stringify(parseBinding(prior)) === canonical) delete result.shortcuts[prior]
      }
      else if (key.length !== 1) {
        let canonical = JSON.stringify(parseBinding(key))
        for (let prior of Object.keys(result.prefixBindings)) if (prior.length > 1 && JSON.stringify(parseBinding(prior)) === canonical) delete result.prefixBindings[prior]
      }
      if (action === null) { delete result[field][key]; continue }
      let object = field === 'shortcuts' && typeof action === 'object' && !Array.isArray(action) ? action as Record<string, unknown> : undefined
      if (object && (Object.keys(object).some(key => !['action', 'when', 'followUp', 'timeoutMs'].includes(key)) || (object.when !== undefined && (typeof object.when !== 'string' || !['always', 'pane-not-editing'].includes(object.when))))) throw new Error(`Invalid shortcut options for ${key}`)
      let name = parseShortcutAction(object ? object.action : action, key)
      if (field === 'shortcuts' && object) {
        let binding = { action: name, when: object.when as 'always' | 'pane-not-editing' | undefined }
        let followUp = object.followUp === undefined ? undefined : parseFollowUp(object.followUp, key)
        let timeoutMs = object.timeoutMs as number | undefined
        if (timeoutMs !== undefined && (!followUp || !Number.isInteger(timeoutMs) || timeoutMs < 250 || timeoutMs > 10000)) throw new Error(`timeoutMs for ${key} requires followUp and must be between 250 and 10000`)
        result.shortcuts[key] = followUp ? { ...binding, followUp, timeoutMs: timeoutMs ?? result.prefixTimeoutMs } : binding
      }
      else result[field][key] = name
    }
  }
  if (keyboard.sequences !== undefined) {
    if (!keyboard.sequences || typeof keyboard.sequences !== 'object' || Array.isArray(keyboard.sequences)) throw new Error('sequences must be a mapping')
    for (let [key, action] of Object.entries(keyboard.sequences)) {
      if (!/^[a-z]{2}$/.test(key)) throw new Error(`Invalid key sequence: ${key}`)
      if (action === null) { delete result.sequences[key]; continue }
      let object = typeof action === 'object' && !Array.isArray(action) ? action as Record<string, unknown> : undefined
      if (object && (Object.keys(object).some(key => !['action', 'when'].includes(key)) || (object.when !== undefined && (typeof object.when !== 'string' || !['always', 'pane-not-editing'].includes(object.when))))) throw new Error(`Invalid sequence context for ${key}`)
      let name = object ? object.action : action
      if (typeof name === 'string') name = normalizeKeyAction(name)
      if (typeof name !== 'string' || (!KEY_ACTIONS.has(name) && !switchClientAction(name) && name !== 'plugins' && !pluginBinding(name))) throw new Error(`Unknown keyboard action for ${key}`)
      result.sequences[key] = object ? { action: name, when: object.when as 'always' | 'pane-not-editing' | undefined } : name
    }
  }
  if (keyboard.keyTables !== undefined) {
    if (!keyboard.keyTables || typeof keyboard.keyTables !== 'object' || Array.isArray(keyboard.keyTables)) throw new Error('keyTables must be a mapping')
    result.keyTables = {}
    for (let [table, bindings] of Object.entries(keyboard.keyTables)) {
      if (!table || ['root', 'prefix', '__proto__', 'constructor', 'prototype'].includes(table)) throw new Error(`Invalid key table: ${table}`)
      if (!bindings || typeof bindings !== 'object' || Array.isArray(bindings)) throw new Error(`Key table '${table}' must be a mapping`)
      let parsed: Record<string, string> = {}
      for (let [key, action] of Object.entries(bindings)) {
        if (key.length !== 1) parseBinding(key)
        if (action === null) continue
        let name = typeof action === 'string' ? normalizeKeyAction(action) : undefined
        if (!name || !KEY_ACTIONS.has(name) && !switchClientAction(name) && !pluginBinding(name)) throw new Error(`Unknown keyboard action for ${table}.${key}`)
        parsed[key] = name
      }
      result.keyTables[table] = parsed
    }
  }
  let plugins: PluginSettings = { 'bmux.forms': { enabled: true, hooks: false }, 'bmux.nordvpn': { enabled: true, hooks: false } }
  if (value.plugins !== undefined) {
    if (!value.plugins || typeof value.plugins !== 'object' || Array.isArray(value.plugins)) throw new Error('plugins must be a mapping')
    for (let [id, raw] of Object.entries(value.plugins)) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Plugin settings must be a mapping')
      let entry = raw as Record<string, unknown>
      if (Object.keys(entry).some(key => !['enabled', 'hooks'].includes(key)) || Object.values(entry).some(value => typeof value !== 'boolean')) throw new Error('Plugin settings support enabled and hooks booleans')
      plugins[id] = { enabled: entry.enabled === true, hooks: entry.hooks === true }
    }
  }
  return { browseRecording: parseBrowseRecording(value.browseRecording), scrolling: parseScrolling(value.scrolling), remotePreviews: parseRemotePreviews(value.remotePreviews), agentFeedback: parseAgentFeedback(value.agentFeedback), automaticUpdates: value.automaticUpdates ?? true, keyboard: result, clickMode: parseClickMode(value.clickMode), accessibility: value.accessibility ?? false, statusBar: value.statusBar ?? 'top', showBuildId: value.showBuildId ?? false, showTabCloseButtons: value.showTabCloseButtons ?? false, sound: value.sound ?? 'allow', showDarkModeButton: value.showDarkModeButton ?? false, vimEditing: value.vimEditing ?? true, labs: { pageMotions: value.labs?.pageMotions ?? false }, searchApps: parseSearchApps(value.searchApps), memory: parseMemory(value.memory), plugins, browser: parseBrowserSettings(value.browser), automation: parseAutomationSettings(value.automation) }
}
export let createConfig = (file: string, onChange: () => void, initialPrefix?: string) => {
  let settings: Settings = { browseRecording: { enabled: true, manual: true }, scrolling: { ...DEFAULT_SCROLLING }, remotePreviews: { ...DEFAULT_REMOTE_PREVIEWS }, agentFeedback: { ...DEFAULT_AGENT_FEEDBACK }, automaticUpdates: true, keyboard: structuredClone(DEFAULT_KEYBOARD), clickMode: structuredClone(DEFAULT_CLICK_MODE), accessibility: false, statusBar: 'top', showBuildId: false, showTabCloseButtons: false, sound: 'allow', showDarkModeButton: false, vimEditing: true, labs: { pageMotions: false }, searchApps: { ...DEFAULT_SEARCH_APPS }, memory: { ...DEFAULT_MEMORY }, plugins: {}, browser: structuredClone(DEFAULT_BROWSER), automation: structuredClone(DEFAULT_AUTOMATION) }, error: string | null = null
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  try { fs.writeFileSync(file, defaultConfigText(initialPrefix), { flag: 'wx', mode: 0o600 }) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
  let reload = () => {
    try { settings = parseConfig(fs.readFileSync(file, 'utf8')); error = null } catch (failure) { error = failure instanceof Error ? failure.message : 'Could not read keyboard configuration' }
    onChange()
  }
  reload()
  fs.watchFile(file, { interval: 500, persistent: false }, reload)
  let updateMany = (entries: [string[], unknown][]) => {
    let document = parseDocument(fs.readFileSync(file, 'utf8'))
    if (document.errors.length) throw new Error('Fix invalid YAML before changing settings')
    for (let [keys, value] of entries) {
      if (value === undefined) document.deleteIn(keys)
      else document.setIn(keys, value)
    }
    let text = document.toString()
    parseConfig(text)
    let temporary = `${file}.tmp`
    fs.writeFileSync(temporary, text, { mode: 0o600 }); fs.renameSync(temporary, file); reload()
  }
  return {
    get browseRecording() { return settings.browseRecording },
    get scrolling() { return settings.scrolling },
    get remotePreviews() { return settings.remotePreviews },
    get agentFeedback() { return settings.agentFeedback },
    get automaticUpdates() { return settings.automaticUpdates },
    get plugins() { return settings.plugins },
    get automation() { return settings.automation },
    get browser() { return settings.browser }, update: (keys: string[], value: unknown) => updateMany([[keys, value]]), updateMany,
    get keyboard() { return settings.keyboard }, get clickMode() { return settings.clickMode }, get memory() { return settings.memory }, get accessibility() { return settings.accessibility }, get statusBar() { return settings.statusBar }, get showBuildId() { return settings.showBuildId }, get showTabCloseButtons() { return settings.showTabCloseButtons }, get sound() { return settings.sound }, get showDarkModeButton() { return settings.showDarkModeButton }, get vimEditing() { return settings.vimEditing }, get labs() { return settings.labs }, get searchApps() { return settings.searchApps }, get error() { return error }, path: file, reload,
    setPrefix: (prefix: string) => {
      parseBinding(prefix)
      let document = parseDocument(fs.readFileSync(file, 'utf8'))
      if (document.errors.length) throw new Error('Fix invalid YAML before changing the prefix')
      document.setIn(['keyboard', 'prefix'], prefix)
      let temporary = `${file}.tmp`
      fs.writeFileSync(temporary, document.toString(), { mode: 0o600 }); fs.renameSync(temporary, file); reload()
    },
    close: () => fs.unwatchFile(file, reload),
  }
}
