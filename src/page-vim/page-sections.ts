import { parentOf } from './page-model'
import type { Box, Fragment } from './page-model'

export type Direction = 'left' | 'down' | 'up' | 'right'
type Item = { from: number; to: number; top: Element; element?: Element; children?: Item[] }
type Area = Box & { rows: number; numeric: boolean }
// Plain groups are the page's normal flow: neighbours merge until a column interrupts them.
type Group = { items: Item[]; plain: boolean }

let shared = (from: number, to: number, start: number, end: number) => Math.min(to, end) - Math.max(from, start)
let away = (value: number, from: number, to: number) => value < from ? from - value : value > to ? value - to : 0

// Areas that sit side by side and are tall enough to read as separate columns.
export let beside = (a: Area, b: Area) => {
  let tall = a.rows > b.rows ? a : b
  return !a.numeric && !b.numeric && Math.min(a.rows, b.rows) >= 3 && tall.rows >= 8 && tall.bottom - tall.top >= 300
    && shared(a.left, a.right, b.left, b.right) <= 2 && shared(a.top, a.bottom, b.top, b.bottom) >= 40
}

// Numbers each fragment with its section: columns stand alone, the flow around them stays together.
export let findSections = (fragments: Fragment[], root: Element): number[] => {
  let trees = new Map<Element, Item>(), known = new Map<Element, Item>()
  let itemFor = (element: Element, top: Element, from: number): Item => {
    let item = known.get(element)
    if (item) return item
    item = { from, to: from, top, element, children: [] }
    known.set(element, item)
    let parent = element === top ? null : parentOf(element)
    if (parent) itemFor(parent, top, from).children!.push(item)
    else trees.set(element, item)
    return item
  }
  for (let [index, fragment] of fragments.entries()) {
    // Fixed bars and panels float over the page, so they never join its flow.
    let top = fragment.fixed ?? root, element = fragment.element
    itemFor(element, top, index).children!.push({ from: index, to: index + 1, top })
    for (let current: Element | null = element; current; current = current === top ? null : parentOf(current)) known.get(current)!.to = index + 1
  }

  let owns = (item: Item, index: number) => (fragments[index].fixed ?? root) === item.top
  let areas = new Map<Item, Area>()
  let areaOf = (item: Item) => {
    let area = areas.get(item)
    if (area) return area
    area = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity, rows: 0, numeric: true }
    let row = -Infinity
    for (let index = item.from; index < item.to; index++) {
      if (!owns(item, index)) continue
      let { box, across, text } = fragments[index]
      area.left = Math.min(area.left, Math.max(box.left, across?.left ?? box.left)); area.right = Math.max(area.right, Math.min(box.right, across?.right ?? box.right))
      area.top = Math.min(area.top, box.top); area.bottom = Math.max(area.bottom, box.bottom)
      if (Math.abs(box.top - row) > (box.bottom - box.top) / 2) { area.rows++; row = box.top }
      if (!/^[\d\s.+−-]*$/.test(text)) area.numeric = false
    }
    let rect = item.element?.getBoundingClientRect()
    if (rect?.width) { area.left = Math.max(area.left, rect.left); area.right = Math.min(area.right, rect.right) }
    areas.set(item, area)
    return area
  }
  let floats = (item: Item) => {
    if (!item.element) return false
    let style = getComputedStyle(item.element)
    return style.float !== 'none' || style.position === 'absolute'
  }

  let divide = (items: Item[]): Group[] => {
    let parent: Element | undefined
    while (items.length === 1 && items[0].children) { parent = items[0].element; items = items[0].children }
    // Cells are columns only when one row makes up the table, as in table layouts.
    let table = parent && getComputedStyle(parent).display === 'table-row' ? parent.closest('table') : undefined
    let cells = table && parent!.getBoundingClientRect().height < table.getBoundingClientRect().height * .6
    let tall = cells ? [] : items.filter(item => item.children && areaOf(item).rows >= 3), asides = new Set<Item>(), marked = new Set<Item>()
    for (let [index, a] of tall.entries()) for (let b of tall.slice(index + 1)) {
      if (!beside(areaOf(a), areaOf(b))) continue
      if (floats(a) === floats(b)) { marked.add(a); marked.add(b) } else asides.add(floats(a) ? a : b)
    }
    let column = (group: Item[]) => divide(group).map(part => ({ ...part, plain: false }))
    if (asides.size) return [...divide(items.filter(item => !asides.has(item))), ...[...asides].flatMap(item => column([item]))]
    if (marked.size) {
      let columns: Item[][] = [], before: Item[] = [], after: Item[] = []
      let inside = (group: Item[], item: Item) => {
        let area = areaOf(item)
        return group.some(other => { let box = areaOf(other); return shared(box.left, box.right, area.left, area.right) > Math.min(box.right - box.left, area.right - area.left) / 2 })
      }
      for (let item of marked) {
        let group = columns.find(group => inside(group, item))
        if (group) group.push(item); else columns.push([item])
      }
      let top = Math.min(...[...marked].map(item => areaOf(item).top))
      for (let item of items) {
        if (marked.has(item)) continue
        let homes = columns.filter(group => inside(group, item))
        if (homes.length === 1) homes[0].push(item)
        else (areaOf(item).top < top ? before : after).push(item)
      }
      if (columns.length > 1) return [
        ...before.length ? divide(before) : [],
        ...columns.flatMap(group => column(group.sort((a, b) => a.from - b.from))),
        ...after.length ? divide(after) : [],
      ]
    }
    let groups: Group[] = []
    for (let item of items) {
      let parts = item.children ? divide(item.children) : []
      if (parts.length < 2 && parts[0]?.plain !== false) parts = [{ items: [item], plain: true }]
      for (let part of parts) {
        let last = groups.at(-1)
        if (part.plain && last?.plain) last.items.push(...part.items); else groups.push({ ...part, items: [...part.items] })
      }
    }
    return groups
  }

  let start = (group: Group) => Math.min(...group.items.map(item => item.from)), result = new Array<number>(fragments.length).fill(0)
  let groups = [...trees.values()].flatMap(tree => divide([tree])).sort((a, b) => start(a) - start(b))
  for (let [section, { items }] of groups.entries()) for (let item of items) for (let index = item.from; index < item.to; index++) if (owns(item, index)) result[index] = section
  return result
}

// Which side of a wider area a narrow one is set into, such as a floated box in an article.
let inset = (outer: Box, inner: Box): Direction | undefined => {
  if (inner.right - inner.left > (outer.right - outer.left) * .6 || inner.left < outer.left - 20 || inner.right > outer.right + 20 || shared(outer.top, outer.bottom, inner.top, inner.bottom) < (inner.bottom - inner.top) * .6) return
  return inner.left - outer.left > outer.right - inner.right ? 'right' : 'left'
}
// The section a direction key reaches from a point in the current one.
export let neighbor = (areas: Box[], current: number, direction: Direction, point: { x: number; y: number }, skip?: (index: number) => boolean) => {
  let here = areas[current], best: number | undefined, distance = Infinity
  for (let [index, area] of areas.entries()) {
    if (index === current || skip?.(index)) continue
    let x = away(point.x, area.left, area.right), y = away(point.y, area.top, area.bottom), cost = x + y
    let side = inset(here, area), back = inset(area, here)
    if (side || back) {
      if (direction !== (side ?? (back === 'right' ? 'left' : 'right'))) continue
      cost += y
    } else if (shared(here.left, here.right, area.left, area.right) <= 8) {
      if (direction !== (area.left > here.left ? 'right' : 'left')) continue
      cost += y
    } else {
      // A fixed bar overlaps the page it covers; the cursor tells which side it is on.
      let below = area.top >= here.bottom - 8 || area.bottom > here.top + 8 && (area.top + area.bottom) / 2 > point.y
      if (direction !== (below ? 'down' : 'up')) continue
    }
    if (cost < distance) { best = index; distance = cost }
  }
  return best
}
