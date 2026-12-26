import { plainField } from './field'
import type { TextField } from './field'

type Mirror = { field: HTMLInputElement | HTMLTextAreaElement; node: Text; host: HTMLElement; left: number; top: number }
let mirrors = new WeakMap<Element, Mirror>(), owners = new WeakMap<Node, Mirror>()
let area: HTMLElement | undefined
export let mirrorArea = () => {
  if (!area) { area = document.createElement('div'); area.className = 'mirrors' }
  return area
}
let copied = ['direction', 'font-family', 'font-feature-settings', 'font-kerning', 'font-size', 'font-size-adjust', 'font-stretch', 'font-style', 'font-variant', 'font-variation-settings', 'font-weight', 'hyphens', 'letter-spacing', 'line-break', 'line-height', 'overflow-wrap', 'tab-size', 'text-align', 'text-indent', 'text-transform', 'word-break', 'word-spacing']

// The browser does not say where the text of an input or textarea is. A hidden copy with the same layout does.
// Its last character keeps an empty last line measurable.
export let mirrorOf = (field: TextField) => {
  if (!plainField(field) || !field.value) return
  let mirror = mirrors.get(field)
  if (!mirror) {
    let host = document.createElement('div'), node = document.createTextNode('')
    host.append(node); mirror = { field, node, host, left: 0, top: 0 }
    mirrors.set(field, mirror); owners.set(node, mirror)
  }
  let { host, node } = mirror, style = getComputedStyle(field), side = (name: string) => parseFloat(style.getPropertyValue(name)) || 0
  let text = field.value + '\u200b', width = field.clientWidth - side('padding-left') - side('padding-right')
  let css = `position:absolute;left:0;top:0;width:${width}px;white-space:${field instanceof HTMLInputElement || field.wrap === 'off' ? 'pre' : 'pre-wrap'};${copied.map(name => `${name}:${style.getPropertyValue(name)}`).join(';')}`
  if (host.dataset.css !== css) { host.style.cssText = css; host.dataset.css = css }
  if (node.data !== text) node.data = text
  mirror.left = field.clientLeft + side('padding-left'); mirror.top = field.clientTop + side('padding-top')
  if (host.parentElement !== area) mirrorArea().append(host)
  return node
}
export let mirrored = (node: Node) => owners.get(node)?.field
// Moves a box measured in the copy to where the field shows that text.
export let shiftOf = (node: Node) => {
  let mirror = owners.get(node)
  if (!mirror) return { x: 0, y: 0 }
  let { field, host, left, top } = mirror, outer = field.getBoundingClientRect(), inner = host.getBoundingClientRect()
  return { x: outer.left + left - field.scrollLeft - inner.left, y: (field instanceof HTMLInputElement ? (outer.top + outer.bottom - inner.height) / 2 : outer.top + top - field.scrollTop) - inner.top }
}
// Copies of fields that left the page.
export let clearMirrors = (all = false) => { for (let host of [...mirrorArea().children]) { let field = owners.get(host.firstChild!)?.field; if (all || !field?.isConnected) host.remove() } }
