import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { SearchApp } from '../shared/search-app'
import { webUrl } from '../shared/web-url'

let localFile = (value: string) => {
  let local = value.startsWith('~/') ? path.join(os.homedir(), value.slice(2)) : value
  let candidates = path.isAbsolute(local) ? [local] : [path.resolve(local), path.resolve(os.homedir(), local)]
  return candidates.find(candidate => fs.existsSync(candidate))
}

export let normalizeUrl = (value: string, searchApp: SearchApp = 'google') => {
  let file = /^[a-z][a-z\d+.-]*:/i.test(value) ? undefined : localFile(value)
  return file ? pathToFileURL(file).href : webUrl(value, searchApp)
}
