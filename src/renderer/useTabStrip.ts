import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { AnimationEvent, RefObject, WheelEvent } from 'react'
import type { InternalWindow } from '../shared/types'
import css from './App.module.css'

type TabSession = { id: string; windows: InternalWindow[] }

export let useTabStrip = (list: RefObject<HTMLDivElement | null>, session: TabSession, selectedId: string, now: number) => {
  let [hidden, setHidden] = useState({ left: 0, right: 0 })
  let [opened, setOpened] = useState<string[]>([])
  let previous = useRef<{ session: string; selected: string; ids: string[] } | undefined>(undefined)
  // The tab kept in view while titles load. Scrolling by hand releases it.
  let following = useRef<string | undefined>(undefined)

  let countHidden = useCallback(() => {
    let element = list.current
    if (!element) return
    let bounds = element.getBoundingClientRect()
    let tabs = Array.from(element.querySelectorAll('[data-window-id]'), tab => tab.getBoundingClientRect())
    let left = tabs.filter(tab => tab.left < bounds.left - 1).length, right = tabs.filter(tab => tab.right > bounds.right + 1).length
    setHidden(current => current.left === left && current.right === right ? current : { left, right })
  }, [list])

  let measure = useCallback(() => {
    let element = list.current
    if (!element) return
    let tabs = Array.from(element.querySelectorAll<HTMLElement>('[data-window-id]')), scrolled = element.scrollLeft
    let labels = tabs.map(tab => {
      let label = tab.querySelector(`.${css.windowLabel}`)
      if (!label) return 0
      let range = document.createRange()
      range.selectNodeContents(label)
      return range.getBoundingClientRect().width
    })
    let widths = () => {
      let activity = tabs.map(tab => tab.querySelector('time')?.getBoundingClientRect().width)
      tabs.forEach((tab, index) => tab.style.setProperty('--window-activity-width', `${activity[index] ? activity[index] + 5 : 0}px`))
      return tabs.map((tab, index) => tab.dataset.pinned === 'true' ? tab.getBoundingClientRect().width : labels[index] + parseFloat(getComputedStyle(tab).minWidth))
    }
    let overflows = (sizes: number[]) => sizes.reduce((total, width) => total + width, 0) + Math.max(0, tabs.length - 1) * GAP > element.clientWidth + 1
    // Start from full tabs so compact ones expand again when room returns.
    element.dataset.compact = 'false'; element.dataset.compressed = 'false'
    if (overflows(widths())) {
      element.dataset.compact = 'true'
      let compact = widths()
      element.style.setProperty('--automatic-tab-width', `${Math.max(0, ...compact.filter((_, index) => tabs[index].dataset.automatic === 'true'))}px`)
      element.dataset.compressed = String(overflows(compact))
    }
    if (element.scrollLeft !== scrolled) element.scrollLeft = scrolled
    let tab = tabs.find(tab => tab.dataset.windowId === following.current)
    if (tab) {
      let item = tab.getBoundingClientRect(), bounds = element.getBoundingClientRect()
      let edge = Math.max(0, Math.min(EDGE, (bounds.width - item.width) / 2))
      if (item.left < bounds.left + edge) element.scrollLeft -= bounds.left + edge - item.left
      else if (item.right > bounds.right - edge) element.scrollLeft += item.right - bounds.right + edge
    }
    countHidden()
  }, [list, countHidden])

  useLayoutEffect(() => {
    let last = previous.current, ids = session.windows.map(window => window.id)
    previous.current = { session: session.id, selected: selectedId, ids }
    let added = last?.session === session.id ? ids.filter(id => !last.ids.includes(id)) : []
    if (last?.session !== session.id || last.selected !== selectedId) following.current = selectedId
    else if (added.length) following.current = added.at(-1)
    if (added.length) setOpened(current => [...current.filter(id => ids.includes(id)), ...added])
    measure()
  }, [session.id, session.windows, selectedId, now, measure])

  useEffect(() => {
    let status = list.current?.closest('footer')
    if (!status) return
    let observer = new ResizeObserver(measure)
    observer.observe(status)
    return () => observer.disconnect()
  }, [list, measure])

  let wheel = (event: WheelEvent<HTMLDivElement>) => {
    let element = list.current
    if (!element) return
    following.current = undefined
    // Horizontal scrolling over the list is native; the arrows sit outside it.
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) element.scrollLeft += event.deltaY
    else if (!element.contains(event.target as Node)) element.scrollLeft += event.deltaX
  }
  let page = (direction: number) => {
    following.current = undefined
    list.current?.scrollBy({ left: direction * list.current.clientWidth * .8, behavior: 'smooth' })
  }
  let endHighlight = (event: AnimationEvent<HTMLDivElement>) => {
    let id = (event.target as HTMLElement).dataset.windowId
    if (id) setOpened(current => current.filter(item => item !== id))
  }
  return { hidden, opened, countHidden, wheel, page, endHighlight }
}

// Room for the arrow that covers the edge while more tabs are hidden there.
let EDGE = 24
let GAP = 3
