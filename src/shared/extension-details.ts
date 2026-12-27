export type ExtensionDetails = {
  description: string
  manifestVersion?: number
  permissions: string[]
  hostPermissions: string[]
  optionalPermissions: string[]
  optionalHostPermissions: string[]
  contentScriptMatches: string[]
  manifestAvailable: boolean
}

export type ExtensionToolbarItem = { id: string; name: string; icon?: string }

// Prefers the smallest icon that stays sharp at 16 points on a Retina display.
export let extensionIconPath = (value: unknown) => {
  let manifest = value as { action?: { default_icon?: unknown }; browser_action?: { default_icon?: unknown }; icons?: unknown } | null
  for (let icons of [manifest?.action?.default_icon ?? manifest?.browser_action?.default_icon, manifest?.icons]) {
    if (typeof icons === 'string') return icons
    if (!icons || typeof icons !== 'object') continue
    let sizes = Object.entries(icons).filter((item): item is [string, string] => Number(item[0]) > 0 && typeof item[1] === 'string').sort((a, b) => Number(a[0]) - Number(b[0]))
    let icon = sizes.find(([size]) => Number(size) >= 32) ?? sizes.at(-1)
    if (icon) return icon[1]
  }
  return undefined
}

export let extensionDetails = (value: unknown): ExtensionDetails => {
  let manifest = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
  let strings = (value: unknown) => Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string'))] : []
  let isHost = (value: string) => value === '<all_urls>' || value.includes('://')
  let permissions = strings(manifest?.permissions), optional = strings(manifest?.optional_permissions)
  return {
    description: typeof manifest?.description === 'string' ? manifest.description : '',
    manifestVersion: typeof manifest?.manifest_version === 'number' ? manifest.manifest_version : undefined,
    permissions: permissions.filter(value => !isHost(value)),
    hostPermissions: strings([...permissions.filter(isHost), ...strings(manifest?.host_permissions)]),
    optionalPermissions: optional.filter(value => !isHost(value)),
    optionalHostPermissions: strings([...optional.filter(isHost), ...strings(manifest?.optional_host_permissions)]),
    contentScriptMatches: strings(Array.isArray(manifest?.content_scripts) ? manifest.content_scripts.flatMap(script => strings(script?.matches)) : []),
    manifestAvailable: !!manifest
  }
}
