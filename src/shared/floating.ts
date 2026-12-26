import type { FloatingPane } from './types'

export let FLOAT_BORDER = 2.25
export let FLOAT_CONTENT_INSET = 6
export let FLOAT_CONTENT_VERTICAL_INSET = 8
export let FLOAT_HEADER = 30
// Native views cannot be clipped by CSS. These follow the radii in renderer/global.css.
export let FLOAT_RADIUS = 16
export let FLOAT_PAGE_RADIUS = 8
export let SPLIT_PAGE_RADIUS = 11
export let POPUP_RADIUS = 8
export let OVERLAY_RADIUS = 12
export let splitEdges = ['left', 'right', 'top', 'bottom'] as const
export type SplitEdge = typeof splitEdges[number]

export let floatingSplitEdge = (x: number, y: number, width: number, height: number, dx: number, dy: number): SplitEdge | undefined => {
  let distance = { left: x, right: width - x, top: y, bottom: height - y }
  let travel = { left: -dx, right: dx, top: -dy, bottom: dy }
  let closest: SplitEdge | undefined
  for (let edge of splitEdges) {
    // Sliding along an edge or clicking the handle should leave the pane floating.
    if (travel[edge] < 6 || distance[edge] > 24) continue
    if (!closest || distance[edge] < distance[closest]) closest = edge
  }
  return closest
}

export let clampFloat = (rect: FloatingPane, width: number, height: number): FloatingPane => {
  width = Math.max(1, width); height = Math.max(1, height)
  let w = Math.round(Math.min(width, Math.max(Math.min(320, width), rect.width)))
  let h = Math.round(Math.min(height, Math.max(Math.min(200, height), rect.height)))
  return { ...rect, width: w, height: h, x: Math.round(Math.max(0, Math.min(width - w, rect.x))), y: Math.round(Math.max(0, Math.min(height - h, rect.y))) }
}
