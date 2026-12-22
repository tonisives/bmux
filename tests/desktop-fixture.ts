import { test as base, _electron as electron } from '@playwright/test'
import type { ElectronApplication } from '@playwright/test'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { closeTestApplication } from './electron-fixture'

export type Desktop = {
  directory: string
  serve: (listener: http.RequestListener) => Promise<string>
  launch: typeof electron.launch
}

// A restart inside a test keeps its profile. The next test always starts clean.
export let test = base.extend<{ desktop: Desktop }>({
  desktop: async ({}, use) => {
    let directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-desktop-'))
    let servers: http.Server[] = []
    let application: ElectronApplication | undefined
    try {
      await use({
        directory,
        serve: async listener => {
          let server = http.createServer(listener)
          servers.push(server)
          server.listen(0, '127.0.0.1')
          await once(server, 'listening')
          return `http://127.0.0.1:${(server.address() as { port: number }).port}`
        },
        launch: async options => {
          application = await electron.launch({
            args: [process.cwd()], ...options,
            env: { ...process.env, BMUX_BACKGROUND: '0', ...options?.env, BMUX_DATA_DIR: directory, BMUX_CONFIG: path.join(directory, 'config.yaml') },
          })
          return application
        },
      })
    } finally {
      try { await closeTestApplication(application) }
      finally {
        for (let server of servers) {
          let closed = new Promise<void>(resolve => server.close(() => resolve()))
          server.closeAllConnections()
          await closed
        }
        await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
      }
    }
  },
})
