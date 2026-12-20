import type { PointerEventHandler } from 'react'
import css from './App.module.css'

export let compactTitle = (title: string) => {
  let characters = Array.from(title)
  return characters.length > 18 ? `${characters.slice(0, 17).join('')}…` : title
}

export let PaneTitle = ({ title, drag }: { title?: string; drag?: PointerEventHandler<HTMLElement> }) => title
  ? <span className={css.paneTitle} data-pane-title title={title} onPointerDown={drag}>{compactTitle(title)}</span>
  : null
