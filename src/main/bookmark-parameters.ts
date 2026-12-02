import fs from 'node:fs'
import path from 'node:path'
import { parseDocument, stringify } from 'yaml'
import { editableBookmarkParameters } from '../shared/bookmark-parameters'
import type { BookmarkParameterSettings, BookmarkParameters } from '../shared/types'
import { writeAtomic } from './store'

export let bookmarkParametersPath = (configFile: string) => path.join(path.dirname(configFile), 'bookmark-parameters.yaml')

let isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
let validParameters = (value: unknown): value is BookmarkParameters => isRecord(value)
  && Object.keys(value).every(key => ['values', 'hidden'].includes(key))
  && isRecord(value.values) && Object.values(value.values).every(item => typeof item === 'string')
  && Array.isArray(value.hidden) && value.hidden.every((item: unknown) => typeof item === 'string')

export let readBookmarkParameters = (file: string): BookmarkParameterSettings => {
  if (!fs.existsSync(file)) return {}
  let document = parseDocument(fs.readFileSync(file, 'utf8'), { uniqueKeys: true })
  if (document.errors.length) throw new Error('Invalid YAML in bookmark parameters file')
  let data = document.toJS({ maxAliasCount: 30 })
  if (!isRecord(data) || !isRecord(data.profiles) || Object.keys(data).some(key => key !== 'profiles')
    || Object.values(data.profiles).some(profile => !isRecord(profile) || Object.values(profile).some(settings => !validParameters(settings)))) throw new Error('Invalid bookmark parameters file')
  return data.profiles as BookmarkParameterSettings
}

export let writeBookmarkParameters = (file: string, settings: BookmarkParameterSettings) => writeAtomic(file, stringify({ profiles: settings }))

export let bookmarkParametersAfterUrlChange = (previous: string, next: string, settings: BookmarkParameters) => {
  let previousQuery = URL.parse(previous)?.searchParams, nextQuery = new URL(next).searchParams
  let sameValues = (key: string) => {
    let old = previousQuery?.getAll(key), updated = nextQuery.getAll(key)
    return old !== undefined && old.length === updated.length && old.every((value, index) => value === updated[index])
  }
  let editSettings = { values: settings.values, hidden: [] }
  let previousKeys = new Set(editableBookmarkParameters(previous, editSettings).map(([key]) => key))
  let keep = new Set(editableBookmarkParameters(next, editSettings).map(([key]) => key).filter(key => (
    previousKeys.has(key) && sameValues(key.startsWith('x:') ? 'q' : key)
  )))
  let values = Object.entries(settings.values).filter(([key]) => keep.has(key))
  let hidden = settings.hidden.filter(key => keep.has(key))
  if (values.length === Object.keys(settings.values).length && hidden.length === settings.hidden.length) return settings
  return { values: Object.fromEntries(values), hidden }
}
