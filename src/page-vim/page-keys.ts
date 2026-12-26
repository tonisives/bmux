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

let fieldEdits = new Set('iaIAoOxXdDcCsSrJpPu~.<>')
let fieldVisualEdits = new Set('IAxXdDcCsSrRJpPuU~<>')
// Keys that change the field under the cursor. `prefix` is what Vim waits on: nothing, a count or register, or the g of gu.
export let editsField = (event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }, { visual, prefix, line, vim }: { visual: boolean; prefix: '' | 'count' | 'g' | 'other'; line: boolean; vim: boolean }) => {
  let { key } = event
  if (event.metaKey || prefix === 'other' || line && 'oOJ'.includes(key)) return false
  if (!vim) return !visual && !event.ctrlKey && !prefix && 'iaIA'.includes(key)
  if (event.ctrlKey) return key === 'r' && !visual && prefix !== 'g'
  return prefix === 'g' ? key.length === 1 && 'uU~J'.includes(key) : (visual ? fieldVisualEdits : fieldEdits).has(key)
}
