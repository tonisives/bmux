import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, SyntheticEvent } from 'react'
import type { DialogPrompt } from '../shared/types'
import css from './MessageDialog.module.css'

export let MessageDialog = ({ prompt, respond }: { prompt: DialogPrompt; respond: (response: number) => Promise<unknown> }) => {
  let dialog = useRef<HTMLDialogElement>(null)
  let [busy, setBusy] = useState(false)
  useEffect(() => {
    let element = dialog.current
    element?.showModal()
    // Without a default button, keys typed as the prompt opens must not answer it.
    if (prompt.defaultId < 0) element?.focus()
    return () => element?.close()
  }, [prompt.defaultId])
  let choose = (response: number) => { if (busy) return; setBusy(true); void respond(response) }
  let click = (event: MouseEvent<HTMLButtonElement>) => choose(Number(event.currentTarget.dataset.response))
  let cancel = (event: SyntheticEvent) => { event.preventDefault(); choose(prompt.cancelId) }
  let keys = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    if (event.key !== 'Escape' && (event.key !== 'Enter' || prompt.defaultId < 0)) return
    event.preventDefault(); event.stopPropagation(); choose(event.key === 'Enter' ? prompt.defaultId : prompt.cancelId)
  }
  return <dialog ref={dialog} className={css.prompt} tabIndex={-1} role="alertdialog" aria-labelledby="dialog-title" aria-describedby={prompt.detail ? 'dialog-description' : undefined} onCancel={cancel} onKeyDown={keys}>
    <h2 id="dialog-title">{prompt.message}</h2>
    {prompt.detail && <p id="dialog-description">{prompt.detail}</p>}
    <div className={css.actions} data-stacked={prompt.stacked || undefined}>{prompt.buttons.map((label, index) => <button key={`${index}:${label}`} data-response={index} data-default={index === prompt.defaultId || undefined} autoFocus={prompt.defaultId >= 0 && index === prompt.cancelId} disabled={busy} onClick={click}>{label} {index === prompt.cancelId || index === prompt.defaultId ? <span>({[index === prompt.cancelId && 'esc', index === prompt.defaultId && 'enter'].filter(Boolean).join(' / ')})</span> : null}</button>)}</div>
  </dialog>
}
