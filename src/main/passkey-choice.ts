import type { WebContents } from 'electron'
import type { MessageDialogOptions } from '../shared/types'

export type PasskeyChoice = 'bitwarden' | 'security-key' | 'cancel'
export type PasskeyRequest = { origin?: string; create?: boolean; signedOut?: boolean; securityKey?: boolean }
type Prompt = { result: Promise<number>; cancel: () => void }

let dialog = ({ origin, create, signedOut, securityKey }: PasskeyRequest) => {
  let host = origin && URL.canParse(origin) ? new URL(origin).host : 'this site'
  let choices: [string, PasskeyChoice][] = [['Bitwarden', 'bitwarden'], ...(securityKey ? [['Security key', 'security-key'] as [string, PasskeyChoice]] : []), ['Cancel', 'cancel']]
  let options: MessageDialogOptions = {
    message: create ? `Create a passkey for ${host}` : `Sign in to ${host} with a passkey`,
    detail: signedOut ? 'Bitwarden is signed out.' : 'Bitwarden is locked.',
    buttons: choices.map(([label]) => label), defaultId: 0, cancelId: choices.length - 1,
  }
  return { options, choices }
}

// `show` returns nothing when no one is viewing the page.
export let createPasskeyChooser = (show: (contents: WebContents, options: MessageDialogOptions) => Prompt | undefined) => {
  let pending = new Map<WebContents, Promise<PasskeyChoice>>()
  return (contents: WebContents, request: PasskeyRequest): Promise<PasskeyChoice> | undefined => {
    // Some sites start overlapping requests from one click.
    let existing = pending.get(contents)
    if (existing) return existing
    let { options, choices } = dialog(request)
    let prompt = show(contents, options)
    if (!prompt) return undefined
    let navigated = (details: { isMainFrame: boolean; isSameDocument: boolean }) => { if (details.isMainFrame && !details.isSameDocument) prompt.cancel() }
    contents.on('did-start-navigation', navigated)
    contents.once('destroyed', prompt.cancel)
    let choice = prompt.result.then(response => choices[response]?.[1] ?? 'cancel').finally(() => {
      pending.delete(contents)
      contents.off('did-start-navigation', navigated)
      contents.off('destroyed', prompt.cancel)
    })
    pending.set(contents, choice)
    return choice
  }
}
