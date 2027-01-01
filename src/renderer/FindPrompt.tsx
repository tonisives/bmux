import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent, KeyboardEvent } from 'react'
import type { Bridge, PublicState } from '../shared/types'
import { CloseButton } from './CloseButton'
import { readFinds, saveFind } from './find-history'
import { VimMode } from './VimMode'
import css from './FindPrompt.module.css'

type FindPromptProps = { state: PublicState; paneId: string; dismiss: () => void }

export let FindPrompt = ({ state, paneId, dismiss }: FindPromptProps) => {
  let [text, setText] = useState(''), [message, setMessage] = useState('')
  let [navigating, setNavigating] = useState(false)
  let ref = useRef<HTMLInputElement>(null), draft = useRef(''), back = useRef(0)
  let result = state.findResults?.[paneId]
  let current = result?.text === text ? result : undefined
  let loading = !!state.loading[paneId], searching = !!current
  let error = (reason: unknown) => setMessage(reason instanceof Error ? reason.message : String(reason))
  useEffect(() => {
    ref.current?.focus()
    return bridge.controls(control => {
      if (control === 'find') ref.current?.focus()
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
  let isPrivate = state.model.sessions.some(session => session.private && session.windows.some(window => window.panes.some(pane => pane.id === paneId)))
  let save = () => { back.current = 0; if (!isPrivate) saveFind(text) }
  let recall = (step: number) => {
    if (!back.current) draft.current = text
    let finds = readFinds().filter(item => item !== draft.current)
    back.current = Math.max(0, Math.min(finds.length, back.current + step))
    setMessage(''); setText(back.current ? finds[finds.length - back.current] : draft.current)
  }
  let change = (event: ChangeEvent<HTMLInputElement>) => { back.current = 0; setMessage(''); setText(event.target.value) }
  let focusPage = () => { void bridge.command({ method: 'focus-page', args: { client: state.clientId } }).catch(error) }
  let search = (forward = true) => {
    if (text) { save(); void bridge.command({ method: 'find', args: { tab: paneId, text, next: searching, forward } }).catch(error) }
    if (navigating) focusPage()
    else ref.current?.focus()
  }
  let next = () => search(), previous = () => search(false)
  let accept = async () => {
    if (!text) return
    save()
    // Without a match there is nothing to step through, so the text stays editable.
    let missing = !!state.labs?.pageMotions && !!current?.finalUpdate && !current.matches
    if (!missing) { ref.current?.blur(); focusPage() }
    // With Vim motions on pages, the match becomes the cursor and the page takes n and N.
    let result = state.labs?.pageMotions ? await bridge.command({ method: 'find', args: { tab: paneId, text, accept: true } }).catch(error) : undefined
    if ((result as { vim?: boolean } | undefined)?.vim) dismiss()
    else if (!missing) setNavigating(true)
  }
  let submit = (event: FormEvent) => {
    event.preventDefault()
    void accept()
  }
  let keys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' && event.ctrlKey) { event.preventDefault(); void accept() }
    else if (event.key === 'Enter' && event.shiftKey) { event.preventDefault(); search(false) }
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) { event.preventDefault(); recall(event.key === 'ArrowUp' ? 1 : -1) }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); dismiss() }
  }
  let summary = current?.matches ? `${current.activeMatchOrdinal || 1} / ${current.matches}${current.finalUpdate ? '' : '…'}` : current?.finalUpdate ? 'No matches' : 'Searching…'
  return <form className={css.find} onSubmit={submit}>
    {navigating ? <VimMode mode="n/N" label="Find navigation mode" /> : <label htmlFor="find">/</label>}
    <input id="find" ref={ref} aria-label="Find in page" aria-description={help} readOnly={navigating} onFocus={edit} value={text} onChange={change} onKeyDown={keys} autoComplete="off" spellCheck={false} />
    {(text || message) && <span className={message ? css.error : undefined} role="status" aria-label="Find results">{message || summary}</span>}
    {text ? <>
      <button type="button" onClick={previous} aria-label="Previous match" title="Previous match"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 10 5-5 5 5" /></svg></button>
      <button type="button" onClick={next} aria-label="Next match" title="Next match"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 6 5 5 5-5" /></svg></button>
      <CloseButton label="Close find" onClick={dismiss} />
    </> : <label className={css.help} htmlFor="find" title={help}>?</label>}
  </form>
}

let help = 'Enter to confirm · ↑ previous searches · n next · N previous · Esc to close'
let bridge = (window as unknown as { bmux: Bridge }).bmux
