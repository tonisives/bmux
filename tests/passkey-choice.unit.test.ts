import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { createPasskeyChooser } from '../src/main/passkey-choice'

let fixture = () => {
  let contents = new EventEmitter() as unknown as WebContents
  let respond!: (response: number) => void
  let result = new Promise<number>(resolve => { respond = resolve })
  let cancel = vi.fn(() => respond(2))
  let show = vi.fn(() => ({ result, cancel }))
  return { contents, respond, cancel, show, choose: createPasskeyChooser(show) }
}

it.each([[0, 'bitwarden'], [1, 'security-key'], [2, 'cancel']])('maps button %i to %s', async (response, choice) => {
  let { contents, respond, show, choose } = fixture()
  let answer = choose(contents, { origin: 'https://accounts.example.com', signedOut: true, securityKey: true })
  respond(response)
  expect(await answer).toBe(choice)
  expect(show).toHaveBeenCalledWith(contents, { message: 'Sign in to accounts.example.com with a passkey', detail: 'Bitwarden is signed out.', buttons: ['Bitwarden', 'Security key', 'Cancel'], defaultId: 0, cancelId: 2 })
  expect((contents as unknown as EventEmitter).listenerCount('did-start-navigation')).toBe(0)
})

it('leaves out the security key when the browser cannot use one', async () => {
  let { contents, respond, show, choose } = fixture()
  let answer = choose(contents, { origin: 'https://example.com', create: true })
  respond(1)
  expect(await answer).toBe('cancel')
  expect(show).toHaveBeenCalledWith(contents, expect.objectContaining({ message: 'Create a passkey for example.com', detail: 'Bitwarden is locked.', buttons: ['Bitwarden', 'Cancel'] }))
})

it('shares one question between overlapping requests from a page', async () => {
  let { contents, respond, show, choose } = fixture()
  let answers = [choose(contents, { securityKey: true }), choose(contents, { securityKey: true })]
  respond(1)
  expect(await Promise.all(answers)).toEqual(['security-key', 'security-key'])
  expect(show).toHaveBeenCalledOnce()
})

it('closes the question when the page navigates away, but not within the page', async () => {
  let { contents, cancel, choose } = fixture()
  let answer = choose(contents, { securityKey: true })
  contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true } as never)
  contents.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false } as never)
  expect(cancel).not.toHaveBeenCalled()
  contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false } as never)
  expect(await answer).toBe('cancel')
})

it('gives no answer when no one is viewing the page', () => {
  expect(createPasskeyChooser(() => undefined)({} as WebContents, {})).toBeUndefined()
})
