import { createRequire } from 'node:module'
import path from 'node:path'

let require = createRequire(import.meta.url)

export let ignorePageBadges = () => {
  if (process.platform === 'darwin') require(path.join(import.meta.dirname, '../native/dock-badge.node'))
}
