import { defineConfig } from '@playwright/test'

// These two files account for about a third of Electron runtime. Keep each
// file's shared fixtures on one desktop and split the rest by filename.
let longest = ['**/browser.electron.test.ts', '**/file-picker.electron.test.ts']
let firstHalf = '**/[a-h]*.electron.test.ts'
let all = '**/*.electron.test.ts'
let shards = [
  { testMatch: longest },
  { testMatch: firstHalf, testIgnore: longest },
  { testMatch: all, testIgnore: [...longest, firstHalf] },
]
let shard = process.env.BMUX_ELECTRON_SHARD
let files = shard ? shards[Number(shard) - 1] : { testMatch: all }
if (!files) throw new Error(`Unknown Electron shard ${shard}`)

let config = defineConfig({
  testDir: './tests', ...files, timeout: 120_000, workers: 1,
  reporter: [['list'], ['./tests/failure-reporter.ts']],
})
export { config as default }
