import { defineConfig } from '@playwright/test'

// With fresh profiles, browser alone and the next three files together each
// take about a quarter of the runtime. New files join the alphabetical split.
let browser = '**/browser.electron.test.ts'
let heavy = ['**/command-search.electron.test.ts', '**/file-picker.electron.test.ts', '**/search-and-wait.electron.test.ts']
let firstHalf = '**/[a-h]*.electron.test.ts'
let all = '**/*.electron.test.ts'
let shards = [
  { testMatch: browser },
  { testMatch: heavy },
  { testMatch: firstHalf, testIgnore: [browser, ...heavy] },
  { testMatch: all, testIgnore: [browser, ...heavy, firstHalf] },
]
let shard = process.env.BMUX_ELECTRON_SHARD
let files = shard ? shards[Number(shard) - 1] : { testMatch: all }
if (!files) throw new Error(`Unknown Electron shard ${shard}`)

let config = defineConfig({
  testDir: './tests', ...files, timeout: 120_000, workers: 1,
  reporter: [['list'], ['./tests/failure-reporter.ts']],
})
export { config as default }
