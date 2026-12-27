import { expect, it } from 'vitest'
import { extensionDetails, extensionIconPath } from '../src/shared/extension-details'

it('separates required, optional, and content script access across manifest versions', () => {
  expect(extensionDetails({
    manifest_version: 2, description: 'Example', permissions: ['tabs', 'https://example.com/*', 'tabs'],
    host_permissions: ['https://example.com/*', '<all_urls>'], optional_permissions: ['bookmarks', 'file:///*'],
    optional_host_permissions: ['https://optional.example/*'], content_scripts: [{ matches: ['https://content.example/*'] }, { matches: ['https://content.example/*'] }]
  })).toEqual({
    description: 'Example', manifestVersion: 2, permissions: ['tabs'], hostPermissions: ['https://example.com/*', '<all_urls>'],
    optionalPermissions: ['bookmarks'], optionalHostPermissions: ['file:///*', 'https://optional.example/*'],
    contentScriptMatches: ['https://content.example/*'], manifestAvailable: true
  })
})

it('distinguishes an unavailable manifest from an extension without permissions', () => {
  expect(extensionDetails(null)).toMatchObject({ manifestAvailable: false, permissions: [], hostPermissions: [] })
  expect(extensionDetails({ manifest_version: 3 })).toMatchObject({ manifestAvailable: true, permissions: [], hostPermissions: [] })
  expect(extensionDetails({ permissions: [null, 1, {}, 'storage'], content_scripts: [null, {}] })).toMatchObject({ permissions: ['storage'], contentScriptMatches: [] })
})

it('picks the toolbar icon from the action before the extension icons', () => {
  expect(extensionIconPath({ action: { default_icon: { 19: 'a19.png', 38: 'a38.png', 128: 'a128.png' } }, icons: { 32: 'i32.png' } })).toBe('a38.png')
  expect(extensionIconPath({ browser_action: { default_icon: 'single.png' } })).toBe('single.png')
  expect(extensionIconPath({ action: {}, icons: { 16: 'i16.png', 24: 'i24.png' } })).toBe('i24.png')
  expect(extensionIconPath({ action: { default_icon: {} } })).toBeUndefined()
  expect(extensionIconPath(null)).toBeUndefined()
})
