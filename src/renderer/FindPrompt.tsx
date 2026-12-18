import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent, KeyboardEvent } from 'react'
import type { Bridge, PublicState } from '../shared/types'
import { CloseButton } from './CloseButton'
import { VimMode } from './VimMode'
import css from './FindPrompt.module.css'

type FindPromptProps = { state: PublicState; paneId: string; vim: boolean; dismiss: () => void }

export let FindPrompt = ({ state, paneId, vim, dismiss }: FindPromptProps) => {
  let [text, setText] = useState(''), [message, setMessage] = useState('')
  let [navigating, setNavigating] = useState(false)
  let ref = useRef<HTMLInputElement>(null)
  let result = state.findResults?.[paneId]
  let current = result?.text === text ? result : undefined
  let loading = !!state.loading[paneId], searching = !!current
  let error = (reason: unknown) => setMessage(reason instanceof Error ? reason.message : String(reason))
  useEffect(() => {
    ref.current?.focus()
    return bridge.controls(control => {
      if (control === 'find' || control === 'vim-find') ref.current?.focus()
    })
  }, [])
  useEffect(() => {
    if (loading || searching) return
    void bridge.command({ method: 'find', args: { tab: paneId, text } }).catch(error)
  }, [text, paneId, loading, searching])
  useEffect(() => () => {
    void bridge.command({ method: 'find', args: { tab: paneId, text: '' } }).catch(() => undefined)
  }, [paneId])
  let edit = () => { setNavigating(false); ref.current?.select() }
  let change = (event: ChangeEvent<HTMLInputElement>) => { setMessage(''); setText(event.target.value) }
  let focusPage = () => { void bridge.command({ method: 'focus-page', args: { client: state.clientId } }).catch(error) }
  let search = (forward = true) => {
    if (text) void bridge.command({ method: 'find', args: { tab: paneId, text, next: searching, forward } }).catch(error)
    if (navigating) focusPage()
    else ref.current?.focus()
  }
  let next = () => search(), previous = () => search(false)
  let accept = () => {
    if (!text) return
    setNavigating(true)
    ref.current?.blur()
    focusPage()
  }
  let submit = (event: FormEvent) => {
    event.preventDefault()
    if (vim) accept()
    else search()
  }
  let keys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' && event.ctrlKey) { event.preventDefault(); accept() }
    else if (event.key === 'Enter' && event.shiftKey) { event.preventDefault(); search(false) }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); dismiss() }
  }
  let hint = vim ? 'Enter then n/N' : 'Enter next · Shift+Enter previous · Ctrl+Enter for n/N'
  let summary = current?.matches ? `${current.activeMatchOrdinal || 1} / ${current.matches}${current.finalUpdate ? '' : '…'}` : current?.finalUpdate ? 'No matches' : 'Searching…'
  return <form className={css.find} onSubmit={submit}>
    {navigating ? <VimMode mode="n/N" label="Find navigation mode" /> : <label htmlFor="find">/</label>}
    <input id="find" ref={ref} aria-label="Find in page" placeholder="Find in page" readOnly={navigating} onFocus={edit} value={text} onChange={change} onKeyDown={keys} autoComplete="off" spellCheck={false} />
    <span className={message ? css.error : !text ? css.hint : undefined} role="status" aria-label="Find results">{message || (text ? summary : hint)}</span>
    <button type="button" onClick={previous} disabled={!text} aria-label="Previous match" title="Previous match"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 10 5-5 5 5" /></svg></button>
    <button type="button" onClick={next} disabled={!text} aria-label="Next match" title="Next match"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 6 5 5 5-5" /></svg></button>
    <CloseButton label="Close find" onClick={dismiss} />
  </form>
}

let bridge = (window as unknown as { bmux: Bridge }).bmux
