export type Shortcut = string | { action: string; when?: 'always' | 'pane-not-editing'; followUp?: Record<string, string>; timeoutMs?: number }
export let shortcutAction = (binding: Shortcut) => typeof binding === 'string' ? binding : binding.action
export let shortcutWhen = (binding: Shortcut) => typeof binding === 'string' ? 'always' : binding.when ?? 'always'
export let shortcutMatchesContext = (binding: Shortcut, paneFocused: boolean, editing: boolean | undefined) => shortcutWhen(binding) === 'always' || (paneFocused && editing === false)
// Vim motions on a page take plain keys and these; other shortcuts keep working there as they do outside text fields.
export let pageMotionsKeep = (input: { key: string; control: boolean; meta: boolean; alt: boolean }) => !input.meta && !input.alt && (!input.control || 'dufbeyhjkl'.includes(input.key.toLowerCase()))
export let shortcutLabel = (key: string, binding: Shortcut) => shortcutWhen(binding) === 'always' ? key : `${key} (pane, outside text fields)`
export type KeyboardConfig = { prefix: string; prefixTimeoutMs: number; shortcuts: Record<string, Shortcut>; sequences: Record<string, Shortcut>; prefixBindings: Record<string, string>; keyTables?: Record<string, Record<string, string>> }
export let DEFAULT_KEYBOARD: KeyboardConfig = {
  prefix: 'Ctrl+B', prefixTimeoutMs: 1600,
  shortcuts: {
    'Ctrl+E': 'vim-editor', 'Cmd+E': 'extensions', 'Cmd+L': 'address', 'Cmd+R': 'reload', 'Cmd+Shift+R': 'hard-reload',
    'Cmd+T': 'new-window', 'Cmd+W': 'close-window', 'CmdOrCtrl+Shift+T': 'reopen-closed', 'Cmd+Shift+W': 'detach', 'Cmd+N': 'new-client', 'Cmd+Shift+N': 'new-private-session', 'Cmd+D': 'bookmark',
    'Cmd+1': 'select-window-1', 'Cmd+2': 'select-window-2', 'Cmd+3': 'select-window-3',
    'Cmd+4': 'select-window-4', 'Cmd+5': 'select-window-5', 'Cmd+6': 'select-window-6',
    'Cmd+7': 'select-window-7', 'Cmd+8': 'select-window-8', 'Cmd+9': 'select-window-9',
    'CmdOrCtrl+F': 'find', 'Cmd+Ctrl+Alt+Shift+W': 'sessions', 'Cmd+[': 'back', 'Cmd+]': 'forward',
    'Cmd+Shift+[': 'previous-window', 'Cmd+Shift+]': 'next-window',
    'Cmd+ShiftRight': 'move-window-right', 'Cmd+ShiftLeft': 'move-window-left',
    n: { action: 'find-next', when: 'pane-not-editing' },
    'Shift+N': { action: 'find-previous', when: 'pane-not-editing' },
    Tab: { action: 'next-window', when: 'pane-not-editing' },
    'Shift+Tab': { action: 'previous-window', when: 'pane-not-editing' },
    'Ctrl+Tab': 'next-window', 'Ctrl+Shift+Tab': 'previous-window',
    'Cmd+Z': { action: 'toggle-pane-zoom', when: 'pane-not-editing' },
    'Cmd+=': 'zoom-in', 'Cmd+Shift+=': 'zoom-in', 'Cmd+-': 'zoom-out', 'Cmd+0': 'zoom-reset',
    'Cmd+Shift+D': 'toggle-dark', 'Cmd+,': 'window-history-back', 'Cmd+.': 'window-history-forward', 'Cmd+Shift+,': 'settings', 'CmdOrCtrl+Shift+.': 'toggle-window-pin', F1: 'help', Escape: 'stop',
  },
  sequences: {},
  prefixBindings: { '=': 'layout-tiled', _: 'maximize-pane-height', '|': 'maximize-pane-width', 'Alt+1': 'layout-even-horizontal', 'Alt+2': 'layout-even-vertical', '1': 'select-window-1', '2': 'select-window-2', '3': 'select-window-3', '4': 'select-window-4', '5': 'select-window-5', '6': 'select-window-6', '7': 'select-window-7', '8': 'select-window-8', '9': 'select-window-9', "'": 'select-window', ':': 'command', '?': 'help', c: 'new-window', n: 'next-window', p: 'previous-window', '%': 'split-right', '"': 'split-down', '!': 'break-pane', E: 'renumber-windows', '.': 'move-window', o: 'next-pane', z: 'toggle-pane-zoom', s: 'sessions', d: 'detach', ',': 'rename-window', r: 'rename-window', x: 'close-pane', '&': 'close-window', '$': 'rename-session', '(': 'previous-session', ')': 'next-session' },
}
export let KEY_ACTIONS = new Set(['layout-tiled', 'layout-even-horizontal', 'layout-even-vertical', 'maximize-pane-height', 'maximize-pane-width', 'vim-editor', 'plugins', 'toggle-dark', 'toggle-adblock', 'click-mode', 'address', 'command', 'find', 'find-next', 'find-previous', 'help', 'sessions', 'bookmark', 'bookmarks', 'history', 'activity', 'downloads', 'extensions', 'profiles', 'settings', 'reload', 'hard-reload', 'stop', 'new-client', 'new-private-session', 'new-window', 'reopen-closed', 'reopen-closed-tab', 'close-pane', 'close-window', 'close-pane-or-window', 'rename-window', 'rename-session', 'previous-session', 'next-session', 'next-window', 'previous-window', 'window-history-back', 'window-history-forward', 'select-window', 'toggle-window-pin', 'lock-window', 'unlock-window', 'renumber-windows', 'move-window', 'move-window-left', 'move-window-right', 'move-window-first', 'move-window-last', ...Array.from({ length: 9 }, (_, index) => `select-window-${index + 1}`), 'next-pane', 'pane-left', 'pane-down', 'pane-up', 'pane-right', 'toggle-pane-zoom', 'split-right', 'split-down', 'break-pane', 'detach', 'back', 'forward', 'scroll-up', 'scroll-down', 'scroll-half-up', 'scroll-half-down', 'scroll-top', 'scroll-bottom', 'zoom-in', 'zoom-out', 'zoom-reset'])
type KeyInput = { key: string; code?: string; meta?: boolean; control?: boolean; alt?: boolean; shift?: boolean }
let named: Record<string, string> = { esc: 'escape', return: 'enter', plus: '=', space: ' ', leftshift: 'shiftleft', rightshift: 'shiftright' }
export let parseBinding = (binding: string, platform = process.platform) => {
  let parts = binding.toLowerCase().split('+'), key = parts.pop() ?? ''
  let modifiers = { meta: false, control: false, alt: false, shift: false }
  for (let modifier of parts) {
    if (['cmd', 'command', 'meta'].includes(modifier)) modifiers.meta = true
    else if (['cmdorctrl', 'commandorcontrol'].includes(modifier)) modifiers[platform === 'darwin' ? 'meta' : 'control'] = true
    else if (['ctrl', 'control'].includes(modifier)) modifiers.control = true
    else if (['alt', 'option'].includes(modifier)) modifiers.alt = true
    else if (modifier === 'shift') modifiers.shift = true
    else throw new Error(`Unknown keyboard modifier: ${modifier}`)
  }
  key = named[key] ?? key
  if (!key || (key.length > 1 && !/^(escape|enter|tab|backspace|delete|left|right|up|down|home|end|pageup|pagedown|shiftleft|shiftright|f(?:[1-9]|1\d|2[0-4]))$/.test(key))) throw new Error(`Invalid key binding: ${binding}`)
  return { ...modifiers, key }
}
export let isModifierKeyBinding = (binding: string, platform = process.platform) => ['shiftleft', 'shiftright'].includes(parseBinding(binding, platform).key)
export let matchesBinding = (binding: string, input: KeyInput, platform = process.platform) => {
  let expected = parseBinding(binding, platform)
  let physical: Record<string, string> = { BracketLeft: '[', BracketRight: ']', Backslash: '\\', Equal: '=', Minus: '-', Comma: ',', Period: '.', ShiftLeft: 'shiftleft', ShiftRight: 'shiftright' }
  let key = physical[input.code ?? ''] ?? (/^Digit[0-9]$/.test(input.code ?? '') ? input.code!.slice(-1) : input.key.toLowerCase().replace(/^arrow/, ''))
  let shift = ['shiftleft', 'shiftright'].includes(key) ? false : !!input.shift
  return expected.key === key && expected.meta === !!input.meta && expected.control === !!input.control && expected.alt === !!input.alt && expected.shift === shift
}

export let prefixAction = (bindings: Record<string, string>, input: KeyInput) => {
  let modified = Object.entries(bindings).find(([key]) => key.length > 1 && matchesBinding(key, input))
  return modified?.[1] ?? (!input.meta && !input.control && !input.alt ? bindings[input.key] : undefined)
}

// Keep older config files working without exposing superseded tab actions.
export let switchClientAction = (action: string) => /^(?:switch-client|switchc)(?:\s|$)/.test(action)
export let readOnlyAction = (action: string) => ['prefix', 'command', 'detach', 'detach-client', 'close-system-window', 'next-session', 'previous-session'].includes(action) || switchClientAction(action)

export let normalizeKeyAction = (action: string) => ({ 'browser-tools': 'plugins', 'new-tab': 'new-window', 'close-tab': 'close-window', 'next-tab': 'next-window', 'previous-tab': 'previous-window' } as Record<string, string>)[action] ?? action
