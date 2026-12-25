export type PageKeyState = { visual: boolean; pending: boolean }
export type PageKeyAction = 'motion' | 'section' | 'field' | 'open' | 'screen' | 'scroll' | 'nudge' | 'block' | 'pass'

export let sectionKeys: Record<string, 'left' | 'down' | 'up' | 'right'> = { h: 'left', j: 'down', k: 'up', l: 'right' }
let edits = new Set('cdprsuxCDJPRSUXZqQ@.&~!=<>:K')
let visualEdits = new Set('cdprsuxCDJPRSUXZIAqQ@.&~!=<>:K')
let named = new Set(['Escape', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'])

// Decides who handles a key. Pages are read-only, so edit commands do nothing.
export let pageKey = (event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }, state: PageKeyState): PageKeyAction => {
  let { key } = event
  if (event.metaKey || event.ctrlKey && event.altKey) return 'pass'
  if (event.ctrlKey) return key in sectionKeys ? 'section' : ['d', 'u', 'f', 'b'].includes(key) ? 'scroll' : 'ey'.includes(key) ? 'nudge' : 'pass'
  if (named.has(key)) return 'motion'
  if (key === 'Enter') return state.visual || state.pending ? 'motion' : 'open'
  if (key.length !== 1) return 'pass'
  if (state.pending) return 'motion'
  if (!state.visual && 'iaIA'.includes(key)) return 'field'
  if (key === 'z' || 'HML{}'.includes(key)) return 'screen'
  return (state.visual ? visualEdits : edits).has(key) || !state.visual && 'oO'.includes(key) ? 'block' : 'motion'
}
