import { expect, it } from 'vitest'
import { cloneWindow, initialModel, newPane, paneInDirection, splitLayout, validateModel } from '../src/main/model'
import { dockAtEdge, dockPane, forgetPlacement, layoutPaneIds, liftPane, raisePane, rememberPlacement } from '../src/main/floating'
import { clampFloat, floatingSplitEdge, FLOAT_BORDER, FLOAT_CONTENT_INSET, FLOAT_CONTENT_VERTICAL_INSET, FLOAT_HEADER } from '../src/shared/floating'

it('suggests the nearest workspace edge only when dragging toward it', () => {
  expect(floatingSplitEdge(8, 100, 800, 600, -80, 10)).toBe('left')
  expect(floatingSplitEdge(795, 20, 800, 600, 90, -40)).toBe('right')
  expect(floatingSplitEdge(20, 5, 800, 600, -80, -40)).toBe('top')
  expect(floatingSplitEdge(200, 600, 800, 600, 0, 90)).toBe('bottom')
  expect(floatingSplitEdge(20, 100, 800, 600, -2, 60)).toBeUndefined()
  expect(floatingSplitEdge(100, 200, 800, 600, -80, 0)).toBeUndefined()
})

it.each(['left', 'right', 'top', 'bottom'] as const)('docks at the %s of the entire layout and keeps the other floats', edge => {
  let model = initialModel(), window = model.sessions[0].windows[0], first = window.panes[0]
  let second = newPane(first.profileId), floating = newPane(first.profileId), other = newPane(first.profileId)
  window.panes.push(second, floating, other)
  window.layout = splitLayout(window.layout, first.id, second.id, 'vertical')
  liftPane(window, floating.id, 800, 600)
  liftPane(window, other.id, 800, 600)
  let layout = structuredClone(window.layout), added = { kind: 'pane', paneId: floating.id }
  dockAtEdge(window, floating.id, edge)
  let before = edge === 'left' || edge === 'top'
  expect(window.layout).toMatchObject({ kind: 'split', axis: edge === 'left' || edge === 'right' ? 'horizontal' : 'vertical', ratio: .5, first: before ? added : layout, second: before ? layout : added })
  expect(window.floating?.map(item => item.paneId)).toEqual([other.id])
  expect(validateModel(model)).toBe(model)
})

it('keeps floating page content inside the visible frame', () => {
  expect(FLOAT_BORDER).toBe(2.25)
  expect(FLOAT_CONTENT_INSET).toBe(6)
  expect(FLOAT_CONTENT_VERTICAL_INSET).toBe(8)
  expect(FLOAT_HEADER).toBe(30)
})

it('remembers the last floating placement and preserves its relative position after a window resize', () => {
  let model = initialModel(), window = model.sessions[0].windows[0], first = window.panes[0]
  let floating = liftPane(window, first.id, 1280, 720)
  Object.assign(floating, { x: 640, y: 360, width: 320, height: 240 })
  rememberPlacement(window, floating, 1280, 720)
  forgetPlacement(window, first.id)
  let second = newPane(first.profileId)
  window.panes = [second]
  let reopened = liftPane(window, second.id, 1280, 720)
  expect(reopened).toMatchObject({ x: 640, y: 360, width: 320, height: 240 })
  forgetPlacement(window, second.id)
  let third = newPane(first.profileId)
  window.panes = [third]
  expect(liftPane(window, third.id, 1920, 1080)).toMatchObject({ x: 1067, y: 630, width: 320, height: 240 })
  expect(validateModel(model)).toBe(model)
})

it('lifts a pane and restores its position, orientation and ratio without replacing tabs', () => {
  let model = initialModel(), window = model.sessions[0].windows[0], first = window.panes[0]
  let second = newPane(first.profileId), third = newPane(first.profileId)
  window.panes.push(second, third)
  window.layout = splitLayout(window.layout, first.id, second.id, 'horizontal')
  window.layout = splitLayout(window.layout, second.id, third.id, 'vertical')
  if (window.layout.kind === 'split') window.layout.ratio = .3
  let original = structuredClone(window.layout)
  let floating = liftPane(window, first.id, 1280, 800)
  expect(layoutPaneIds(window.layout)).toEqual([second.id, third.id])
  expect(validateModel(model)).toBe(model)
  forgetPlacement(window, first.id); dockPane(window, first.id, floating)
  expect(window.layout).toMatchObject({ ...original, id: expect.any(String) })
  expect(window.panes[0]).toBe(first)
  expect(validateModel(model)).toBe(model)
})

it('supports only-floating windows, stale docking targets, and stacking', () => {
  let model = initialModel(), window = model.sessions[0].windows[0], first = window.panes[0]
  let second = newPane(first.profileId)
  window.panes.push(second); window.layout = splitLayout(window.layout, first.id, second.id, 'vertical')
  let floating = liftPane(window, first.id, 1000, 800)
  liftPane(window, second.id, 1000, 800)
  expect(window.layout).toBeNull()
  dockAtEdge(window, first.id, 'left')
  expect(window.layout).toBeNull()
  expect(validateModel(model)).toBe(model)
  raisePane(window, first.id)
  expect(window.floating?.at(-1)?.paneId).toBe(first.id)
  forgetPlacement(window, first.id); dockPane(window, first.id, floating)
  expect(window.layout).toEqual({ kind: 'pane', paneId: first.id })
  expect(validateModel(model)).toBe(model)
})

it('clones floating placements and validates persisted geometry and membership', () => {
  let model = initialModel(), window = model.sessions[0].windows[0], first = window.panes[0]
  expect(validateModel(JSON.parse(JSON.stringify(model)))).toEqual(model)
  liftPane(window, first.id, 1000, 800)
  let copy = cloneWindow(window)
  expect(copy.floating?.[0].paneId).toBe(copy.panes[0].id)
  expect(copy.floating?.[0].paneId).not.toBe(first.id)
  expect(validateModel(JSON.parse(JSON.stringify(model)))).toEqual(model)
  window.layout = { kind: 'pane', paneId: first.id }
  expect(() => validateModel(model)).toThrow('Invalid layout leaves')
  window.layout = null
  window.floating![0].width = NaN
  expect(() => validateModel(model)).toThrow('Invalid floating geometry')
})

it('clamps to the available workspace and navigates overlapping rectangles', () => {
  let rect = clampFloat({ paneId: 'a', x: 1200, y: 900, width: 900, height: 700 }, 500, 300)
  expect(rect).toMatchObject({ x: 0, y: 0, width: 500, height: 300 })
  expect(clampFloat({ ...rect, width: 1, height: 1 }, 200, 100)).toMatchObject({ width: 200, height: 100 })
  let panes = [{ paneId: 'a', x: 0, y: 0, width: 600, height: 500 }, { paneId: 'b', x: 200, y: 100, width: 500, height: 300 }]
  expect(paneInDirection(null, 'a', 'right', panes)).toBe('b')
  expect(paneInDirection(null, 'b', 'left', panes)).toBe('a')
})
