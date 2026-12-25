import { parentOf } from './page-model'
import type { Box, Fragment } from './page-model'

export type Direction = 'left' | 'down' | 'up' | 'right'
type Item = { from: number; to: number; top: Element; element?: Element; children?: Item[] }
type Area = Box & { rows: number; numeric: boolean }
// Plain groups are the page's normal flow. It reads as one document around the columns beside it.
type Group = { items: Item[]; plain: boolean }

let shared = (from: number, to: number, start: number, end: number) => Math.min(to, end) - Math.max(from, start)
let away = (value: number, from: number, to: number) => value < from ? from - value : value > to ? value - to : 0

// Areas that sit side by side and are tall enough to read as separate columns.
export let beside = (a: Area, b: Area) => {
  let tall = a.rows > b.rows ? a : b
  return !a.numeric && !b.numeric && Math.min(a.rows, b.rows) >= 3 && tall.rows >= 8 && tall.bottom - tall.top >= 300
    && shared(a.left, a.right, b.left, b.right) <= 2 && shared(a.top, a.bottom, b.top, b.bottom) >= 40
}

let documents = 'main,article,[role="main"]'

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
    area = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity, rows: 0, numeric: false }
    let row = -Infinity, numbers = 0, words = 0
    for (let index = item.from; index < item.to; index++) {
      if (!owns(item, index)) continue
      let { box, across, text, control } = fragments[index]
      area.left = Math.min(area.left, Math.max(box.left, across?.left ?? box.left)); area.right = Math.max(area.right, Math.min(box.right, across?.right ?? box.right))
      area.top = Math.min(area.top, box.top); area.bottom = Math.max(area.bottom, box.bottom)
      if (Math.abs(box.top - row) > (box.bottom - box.top) / 2) { area.rows++; row = box.top }
      if (!control) { if (/^[\d\s.+−-]*$/.test(text)) numbers++; else words++ }
    }
    area.numeric = numbers > 0 && !words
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
      if (columns.length > 1) {
        // The main column continues what is above and below the columns.
        let width = (group: Item[]) => Math.max(...group.map(item => areaOf(item).right)) - Math.min(...group.map(item => areaOf(item).left))
        let named = columns.filter(group => group.some(({ element }) => element?.matches(documents) || element?.querySelector(documents)))
        let flow = named.length === 1 ? named[0] : columns.reduce((a, b) => width(b) > width(a) ? b : a), order = (a: Item, b: Item) => a.from - b.from
        return [...divide([...before, ...flow, ...after].sort(order)), ...columns.filter(group => group !== flow).flatMap(group => column(group.sort(order)))]
      }
    }
    let groups: Group[] = []
    for (let item of items) {
      let parts = item.children ? divide(item.children) : []
      if (parts.length < 2 && parts[0]?.plain !== false) parts = [{ items: [item], plain: true }]
      for (let part of parts) {
        let flow = part.plain ? groups.find(group => group.plain) : undefined
        if (flow) flow.items.push(...part.items); else groups.push({ ...part, items: [...part.items] })
      }
    }
    return groups
  }

  let start = (group: Group) => Math.min(...group.items.map(item => item.from)), result = new Array<number>(fragments.length).fill(0)
  let groups = [...trees.values()].flatMap(tree => divide([tree])).sort((a, b) => start(a) - start(b))
  for (let [section, { items }] of groups.entries()) for (let item of items) for (let index = item.from; index < item.to; index++) if (owns(item, index)) result[index] = section
  return result
}

// A section's rows and page elements as they show; its box also covers rows scrolled out of a panel.
export type Row = Box & { line: number }
export type Region = { box: Box; rows: Row[]; parts: Box[]; fixed: boolean }
// One stretch of a section's outline. Line numbers align to its text.
export type Band = Box & { text: number }
type Relation = { side: 'left' | 'right'; mine: Box; theirs: Box }

let middle = (box: Box) => (box.top + box.bottom) / 2
let spanOf = (boxes: Box[]): Box => boxes.reduce((a, b) => ({ left: Math.min(a.left, b.left), right: Math.max(a.right, b.right), top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) }))
let crosses = (a: Box, b: Box) => shared(a.left, a.right, b.left, b.right) > 8
let relations = new WeakMap<Region, Map<Region, Relation | undefined>>()
// How two sections lie next to each other, going only by the rows at the same height.
let relate = (here: Region, other: Region): Relation | undefined => {
  let known = relations.get(here)
  if (!known) relations.set(here, known = new Map())
  if (known.has(other)) return known.get(other)
  let facing = (region: Region, box: Box) => region.rows.filter(row => middle(row) >= box.top && middle(row) <= box.bottom)
  let ours = facing(here, other.box), others = facing(other, here.box), relation: Relation | undefined
  if (ours.length && others.length) {
    let mine = spanOf(ours), theirs = spanOf(others), narrow = mine.right - mine.left <= theirs.right - theirs.left
    // A few wide rows, such as a banner, may cross the narrower section.
    let wide = narrow ? others : ours, clear = wide.filter(row => !crosses(row, narrow ? mine : theirs))
    if (clear.length > wide.length * .75) {
      if (narrow) theirs = spanOf(clear); else mine = spanOf(clear)
      if (!crosses(mine, theirs)) relation = { mine, theirs, side: theirs.left > mine.left ? 'right' : 'left' }
    }
  }
  known.set(other, relation)
  return relation
}

// The section a direction key reaches from a point in the current one, and the line when it is a certain one.
export let neighbor = (regions: Region[], current: number, direction: Direction, point: { x: number; y: number }, skip?: (region: Region) => boolean) => {
  let here = regions[current], best: { section: number; line?: number } | undefined, distance = Infinity
  for (let [section, region] of regions.entries()) {
    if (section === current || skip?.(region)) continue
    let { box } = region, side = relate(here, region)?.side, line: number | undefined
    let y = away(point.y, box.top, box.bottom), cost = away(point.x, box.left, box.right) + y
    if (side && side === direction) cost += y
    else if (side) {
      if (direction === 'left' || direction === 'right') continue
      // The page around a column also runs above and below it.
      let rows = region.rows.filter(row => crosses(row, here.box) && (direction === 'up' ? middle(row) < here.box.top : middle(row) > here.box.bottom))
      if (!rows.length) continue
      let row = rows.reduce((a, b) => Math.abs(middle(b) - point.y) < Math.abs(middle(a) - point.y) ? b : a)
      line = row.line; cost = away(point.y, row.top, row.bottom)
    } else {
      // A fixed bar overlaps the page it covers; the cursor tells which side it is on.
      let below = box.top >= here.box.bottom - 8 || box.bottom > here.box.top + 8 && middle(box) > point.y
      if (direction !== (below ? 'down' : 'up')) continue
    }
    if (cost < distance) { best = { section, line }; distance = cost }
  }
  return best
}

let outerOf = (region: Region) => spanOf([{ ...region.box, right: region.box.right + 8 }, ...region.parts])
type Cut = { side: 'left' | 'right'; from: number; to: number; edge: number }
// The stretch a section gives up to the one beside it. It is endless when nothing of the section lies above or below.
let cutOf = (here: Region, other: Region): Cut | undefined => {
  let relation = relate(here, other)
  if (!relation) return
  let { side, mine, theirs } = relation, [first, second] = side === 'right' ? [mine, theirs] : [theirs, mine]
  // Both sides agree on one edge: where the right one starts, with room for its line numbers.
  let facing = (region: Region, box: Box) => region.parts.filter(part => shared(part.top, part.bottom, box.top, box.bottom) > 0 && !crosses(part, box))
  let ends = facing(side === 'right' ? here : other, second).map(part => part.right), starts = facing(side === 'right' ? other : here, first).map(part => part.left)
  let edge = Math.max(ends.length ? Math.max(...ends) : first.right + 8, Math.min(...starts, second.left - 28)), crossing = here.rows.filter(row => crosses(row, theirs)), parts = here.parts.filter(part => crosses(part, theirs))
  let above = Math.max(...crossing.filter(row => middle(row) < theirs.top).map(row => row.bottom)), below = Math.min(...crossing.filter(row => middle(row) > theirs.bottom).map(row => row.top))
  let start = Math.max(...parts.filter(part => part.bottom <= theirs.top + 4).map(part => part.bottom)), end = Math.min(...parts.filter(part => part.top >= theirs.bottom - 4).map(part => part.top))
  return { side, edge, from: start >= above ? start : (above + theirs.top) / 2, to: end <= below ? end : (below + theirs.bottom) / 2 }
}

// Outlines a section as stacked bands that step around the columns beside it.
// Like panes, the sections of a page share their edges and fill it. Fixed bars keep their own size.
export let bandsOf = (regions: Region[], index: number, page: Box): Band[] => {
  let here = regions[index], others = regions.filter(other => other !== here && other.fixed === here.fixed), outer = outerOf(here)
  let cuts = others.map(other => cutOf(here, other)).filter(cut => !!cut)
  if (!here.fixed) {
    let tops = [Math.min(page.top, ...regions.filter(region => !region.fixed).map(region => region.box.top))], bottoms = [Math.max(page.bottom, ...regions.filter(region => !region.fixed).map(region => region.box.bottom))]
    for (let other of others) {
      let around = cutOf(other, here)
      if (around) { tops.push(around.from); bottoms.push(around.to); continue }
      if (!crosses(here.box, other.box)) continue
      if (other.box.bottom <= here.box.top + 4) tops.push((outerOf(other).bottom + outer.top) / 2)
      if (other.box.top >= here.box.bottom - 4) bottoms.push((outerOf(other).top + outer.bottom) / 2)
    }
    outer = { left: Math.min(page.left, outer.left), right: Math.max(page.right, outer.right), top: Math.min(here.box.top, Math.max(...tops)), bottom: Math.max(here.box.bottom, Math.min(...bottoms)) }
  }
  let { top, bottom } = outer, bands: Band[] = [], free = Infinity
  let edges = [top, bottom, ...cuts.flatMap(({ from, to }) => [from, to]).filter(edge => edge > top && edge < bottom)].sort((a, b) => a - b)
  for (let [index, from] of edges.slice(0, -1).entries()) {
    let to = edges[index + 1], center = (from + to) / 2, inside = cuts.filter(cut => cut.from < center && cut.to > center), starts = inside.filter(cut => cut.side === 'left')
    if (to - from < 1) continue
    let text = Math.min(...here.rows.filter(row => middle(row) > from && middle(row) < to).map(row => row.left), here.box.right)
    let band = { left: starts.length ? Math.max(...starts.map(cut => cut.edge)) : -Infinity, right: Math.min(outer.right, ...inside.filter(cut => cut.side === 'right').map(cut => cut.edge)), top: from, bottom: to, text }
    if (!starts.length) free = Math.min(free, text)
    let last = bands.at(-1)
    if (last && last.left === band.left && last.right === band.right) { last.bottom = to; last.text = Math.min(last.text, text) } else bands.push(band)
  }
  // Bands with nothing on their left share one gutter.
  return bands.map(band => band.left === -Infinity ? { ...band, left: Math.min(outer.left, free - 28), text: free } : band)
}
