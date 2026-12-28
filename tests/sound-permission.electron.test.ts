import { test, expect, _electron as electron } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import http from 'node:http'
import { initialModel } from '../src/main/model'
import { closeTestApplication } from './electron-fixture'

test('websites stay muted until sound is allowed for the site', async () => {
  let directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-sound-'))
  let fixtures = path.join(process.cwd(), 'tests/fixtures')
  let media = await fs.readFile(path.join(fixtures, 'local-media.mp4')), mediaPage = await fs.readFile(path.join(fixtures, 'local-media.html'))
  let server = http.createServer((request, response) => {
    if (request.url === '/local-media.mp4') { response.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': media.length }); response.end(media); return }
    if (request.url === '/local-media.html') { response.writeHead(200, { 'Content-Type': 'text/html' }); response.end(mediaPage); return }
    response.writeHead(200, { 'Content-Type': 'text/html' })
    response.end('<!doctype html><title>Sound fixture</title><h1>Sound fixture</h1>')
  })
  let application: ElectronApplication | undefined
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    let { port } = server.address() as { port: number }
    let origin = `http://127.0.0.1:${port}`, otherOrigin = `http://localhost:${port}`
    let model = initialModel(), profile = model.profiles[0], pane = model.sessions[0].windows[0].panes[0]
    await fs.writeFile(path.join(directory, 'state.json'), JSON.stringify(model))
    let config = path.join(directory, 'config.yaml')
    let configure = (sound: string) => fs.writeFile(config, `sound: ${sound}\nkeyboard: {}\nbrowser:\n  autoUpdateFilters: false\n`)
    await configure('ask')
    application = await electron.launch({ args: [process.cwd()], env: { ...process.env, BMUX_DATA_DIR: directory, BMUX_CONFIG: config, BMUX_BACKGROUND: '0' } })
    let browserPage = async (matches: (page: Page) => boolean) => {
      await expect.poll(() => application!.context().pages().some(matches)).toBe(true)
      return application!.context().pages().find(matches)!
    }
    let chrome = await browserPage(page => /\/renderer\/index\.html$/.test(page.url()))
    let rpc = (method: string, args: Record<string, unknown> = {}) => chrome.evaluate(({ method, args }) => (window as any).bmux.command({ method, args }), { method, args })
    let visit = async (url: string) => {
      await rpc('navigate', { tab: pane.id, url })
      await browserPage(page => page.url() === url)
    }
    let pageMuted = (url: string) => application!.evaluate(({ webContents }, url) => webContents.getAllWebContents().find(contents => contents.getURL() === url)?.isAudioMuted(), url)
    let savedSound = async () => new Map<string, boolean>(JSON.parse(await fs.readFile(path.join(directory, 'permissions.json'), 'utf8').catch(() => '[]'))).get(`${profile.id}|${origin}|sound`)

    let mediaUrl = `${origin}/local-media.html`
    let unmute = chrome.getByRole('button', { name: /^Unmute window / }), mute = chrome.getByRole('button', { name: /^Mute window / })
    await visit(mediaUrl)
    await expect.poll(() => pageMuted(mediaUrl)).toBe(true)
    await expect(unmute).toHaveCount(0)
    await (await browserPage(page => page.url() === mediaUrl)).evaluate(() => { let video = document.querySelector('video')!; video.loop = true; return video.play() })
    await expect(unmute).toBeVisible()
    await chrome.screenshot({ path: 'artifacts/sound-muted-site.png' })
    // Feeds pause one video as the next one starts.
    let mediaTab = await browserPage(page => page.url() === mediaUrl)
    let pause = async (index: number) => {
      await application!.evaluate(({ webContents }, url) => { (globalThis as any).mediaPaused = new Promise<void>(resolve => webContents.getAllWebContents().find(contents => contents.getURL() === url)!.once('media-paused', () => resolve())) }, mediaUrl)
      await mediaTab.evaluate(index => document.querySelectorAll('video')[index].pause(), index)
      await application!.evaluate(() => (globalThis as any).mediaPaused)
    }
    await mediaTab.evaluate(() => { let next = document.querySelector('video')!.cloneNode() as HTMLVideoElement; next.loop = true; document.body.append(next); return next.play() })
    await pause(0)
    await mediaTab.waitForTimeout(1000)
    await expect(unmute).toBeVisible()
    await pause(1)
    await expect(unmute).toHaveCount(0)
    await mediaTab.evaluate(() => document.querySelectorAll('video')[1].play())
    await expect(unmute).toBeVisible()
    await unmute.click()
    await expect(mute).toBeVisible()
    await expect.poll(() => pageMuted(mediaUrl)).toBe(false)
    await expect.poll(savedSound).toBe(true)
    await rpc('permission.sound.set', { tab: pane.id, origin })
    await expect(unmute).toBeVisible()
    await rpc('permission.sound.set', { tab: pane.id, origin, allow: false })
    await expect(unmute).toHaveCount(0)
    await expect.poll(() => pageMuted(mediaUrl)).toBe(true)
    await rpc('permission.sound.set', { tab: pane.id, origin })

    await visit(`${origin}/first`)
    await expect.poll(() => pageMuted(`${origin}/first`)).toBe(true)

    await chrome.getByRole('button', { name: /^Site information:/ }).click()
    await chrome.getByRole('dialog', { name: 'Site information', exact: true }).getByRole('button', { name: 'Permissions', exact: true }).click()
    let permissions = chrome.getByRole('dialog', { name: 'Permissions', exact: true })
    await permissions.getByRole('button', { name: 'Sound Muted', exact: true }).click()
    await permissions.getByRole('button', { name: 'Allow', exact: true }).click()
    await expect(permissions.getByRole('button', { name: 'Sound Allowed', exact: true })).toBeVisible()
    await expect.poll(() => pageMuted(`${origin}/first`)).toBe(false)
    await expect.poll(savedSound).toBe(true)
    await chrome.screenshot({ path: 'artifacts/sound-permission.png' })

    await visit(`${otherOrigin}/other`)
    await expect.poll(() => pageMuted(`${otherOrigin}/other`)).toBe(true)
    await visit(`${origin}/second`)
    await expect.poll(() => pageMuted(`${origin}/second`)).toBe(false)

    await rpc('permission.sound.set', { tab: pane.id, origin, allow: false })
    await expect.poll(() => pageMuted(`${origin}/second`)).toBe(true)
    await expect.poll(savedSound).toBe(false)
    await configure('allow')
    await expect.poll(async () => (await rpc('state')).sound).toBe('allow')
    expect(await pageMuted(`${origin}/second`)).toBe(true)
    await rpc('permission.sound.set', { tab: pane.id, origin })
    await expect.poll(() => pageMuted(`${origin}/second`)).toBe(false)
    await configure('ask')
    await expect.poll(() => pageMuted(`${origin}/second`)).toBe(true)
  } finally {
    await closeTestApplication(application)
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    await fs.rm(directory, { recursive: true, force: true })
  }
})
