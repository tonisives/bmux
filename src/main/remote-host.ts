import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { WebSocket } from 'ws'
import { remoteIdentity, createEnvelopeVerifier } from './remote-identity'
import type { createRuntime } from './runtime'
import type { RemoteEnvelope } from '../shared/remote'
import { sessionActivityTime } from '../shared/pane-activity'
import { agentInfo } from '../shared/agent-info'
import { encryptRemotePreview } from '../shared/remote-preview'
import { buildInfo } from '../shared/build-info'
import { startAccountRelay } from './account-relay'
import { remoteStreamQuality, type RemoteStreamQuality, type RemoteRPCRequest } from '../shared/remote-management'

type PublicKey = { kty: string; crv: string; x: string }
type Config = { url: string; token: string; identityFile?: string; service?: string }
type Stream = { close: () => void; answer: (sdp: RTCSessionDescriptionInit) => void; candidate: (value: RTCIceCandidateInit) => void; send: (data: string) => void; quality: (quality: RemoteStreamQuality) => Promise<RemoteStreamQuality> }
let connectFingerprints = (
  catalog: ReturnType<typeof createRuntime>['remote']['fingerprints'],
  origin: string, token: string, onReady: () => void,
) => {
  let controller = new AbortController()
  let { signal } = controller
  let enabled = false, pending = false
  let running: Promise<void> | undefined
  let retry: ReturnType<typeof setTimeout> | undefined, delay = 1000

  let sync = async () => {
    clearTimeout(retry)
    try {
      // Changes arriving during a fetch need one more pass with a fresh snapshot.
      do {
        pending = false
        await catalog.synchronize(origin, token, signal)
        signal.throwIfAborted()
        delay = 1000
      } while (pending)
      onReady()
    } catch (error) {
      if (!signal.aborted) {
        retry = setTimeout(changed, delay)
        delay = Math.min(delay * 2, 60000)
      }
      throw error
    } finally {
      running = undefined
    }
  }
  let refresh = () => running ??= sync()
  let changed = () => {
    if (!enabled || signal.aborted) return
    if (running) pending = true
    else void refresh().catch(() => undefined)
  }
  catalog.bind(origin, token, changed)
  return {
    ready: (notifications: boolean) => {
      // Older relays only send ready on connection and TURN renewal.
      if (enabled && notifications) return
      enabled = true
      changed()
    },
    changed, refresh,
    close: () => { controller.abort(); clearTimeout(retry) },
  }
}

export let startRemoteHost = (runtime: ReturnType<typeof createRuntime>, directory: string, configFile: string) => {
  let config = (): Config => {
    if (fs.statSync(configFile).mode & 0o077) throw new Error('Remote configuration must have mode 600')
    let value = JSON.parse(fs.readFileSync(configFile, 'utf8')) as Config
    let url = new URL(value.url)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) throw new Error('Remote service requires HTTPS')
    if (!value.token) throw new Error('Invalid remote configuration')
    return value
  }
  let initial = config(), identity = remoteIdentity(initial.identityFile ?? path.join(directory, 'remote-identity.pem'))
  runtime.remote.enablePreviews()
  let fingerprintSync: ReturnType<typeof connectFingerprints> | undefined
  let fingerprintReady = false
  let hostFile = path.join(directory, 'remote-host-id')
  if (!fs.existsSync(hostFile)) fs.writeFileSync(hostFile, randomUUID(), { mode: 0o600, flag: 'wx' })
  let hostId = fs.readFileSync(hostFile, 'utf8').trim(), generation = randomUUID()
  let authorized = new Map<string, { key: PublicKey; permission: 'watch' | 'control'; owner: boolean }>()
  let allowed = (id: string) => authorized.get(id)?.permission
  let verify = createEnvelopeVerifier(hostId, generation, () => Object.fromEntries([...authorized].map(([id, value]) => [id, value.key])))
  let socket: WebSocket | undefined, stopped = false, retry: ReturnType<typeof setTimeout> | undefined, backoff = 1000
  let accountRelay: ReturnType<typeof startAccountRelay> | undefined
  let opening = new Map<string, symbol>()
  let previewing = new Set<string>()
  let streams = new Map<string, { owner: string; view?: string; metadata: boolean; session?: string; peer: Stream; pane?: string; request?: string; connection: string; expires?: number; expiry?: ReturnType<typeof setTimeout>; renewing?: boolean }>(), iceServers: RTCIceServer[] = []
  let activitySupported = false
  let reportingActivity = false
  let reportActivity = () => { if (reportingActivity) return; reportingActivity = true; setTimeout(() => { reportingActivity = false; if (activitySupported) for (let event of runtime.activity.events().slice(0,100)) send({type:'activity',event}) },100).unref() }
  let streamPermits = false
  let attention = new Map<string, { target: ReturnType<typeof runtime.remote.attentionHistory>[number]; acknowledged: boolean }>()
  let reportAttention = () => {
    runtime.remote.attentions()
    for (let target of runtime.remote.attentionHistory()) {
      if (target.status === 'resolved' && target.attempt?.outcome !== 'verified') continue
      let item = attention.get(target.episode)
      if (!item || item.target.revision !== target.revision) attention.set(target.episode, { target, acknowledged: false })
    }
    for (let item of attention.values()) {
      if (!item.acknowledged) send({ type:'attention', ...item.target })
    }
  }
  let permits = new Map<string, { resolve: () => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>()
  let jobs = new Map<string, { at: number; result?: string }>()
  let day = new Date().toISOString().slice(0, 10)
  let sequence = 0, started = 0, succeeded = 0, failed = 0, browserMs = 0, lastUsage = Date.now()
  let send = (value: unknown) => { if (socket?.readyState === WebSocket.OPEN && socket.bufferedAmount < 262144) socket.send(JSON.stringify(value)) }
  let permit = (id: string, connection: string, pane: string, renew = false) => {
    if (!streamPermits) return Promise.resolve()
    let request = randomUUID()
    return new Promise<void>((resolve, reject) => {
      let timer = setTimeout(() => { permits.delete(request); reject(new Error('Stream permit unavailable')) }, 5000)
      permits.set(request, { resolve, reject, timer })
      send({ type: renew ? 'stream-renew' : 'stream-acquire', request, viewer: id, connection, pane })
    })
  }
  let releasePermit = (connection: string) => { if (streamPermits) send({ type: 'stream-release', connection }) }
  let lastSessions = ''
  let advertise = () => {
    let definitions = runtime.state().automationAgents?.definitions ?? {}
    let sessions = runtime.model.sessions.filter(session => !session.ephemeral).map(session => ({
      id: session.id, name: session.name, revision: runtime.remote.sessionRevision(session.id), defaultProfileId: session.defaultProfileId, private: session.private === true, workspace: 1, canClose: process.env.BMUX_INTERACTIVE_ONLY !== 'true', canClosePages: process.env.BMUX_INTERACTIVE_ONLY !== 'true', canPreview: true, lastActivityAt: sessionActivityTime(session),
      windows: session.windows.map(window => ({ id: window.id, number: window.number, name: window.name, automaticName: window.automaticName, pinned: window.pinned, layout: window.layout, floating: window.floating, lastActivityAt: Math.max(0, ...window.panes.map(pane => pane.lastActivityAt ?? 0)), panes: window.panes.map(pane => ({ id: pane.id, title: pane.title, lastActivityAt: pane.lastActivityAt })) })),
      panes: session.windows.flatMap(window => window.panes.map(pane => {
        let { agentOrigin: _origin, ...actor } = pane.lastUsedBy === 'human' ? {} : agentInfo(pane)
        let fields = actor.agentType ? definitions[actor.agentType]?.fields : undefined
        return { id: pane.id, title: pane.title, lastActivityAt: pane.lastActivityAt, ...actor, ...(fields ? { agentFields: Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.label])) } : {}) }
      })),
    }))
    let capabilities = { ...runtime.remote.capabilities, ...(fingerprintReady ? { fingerprints:1 } : {}) }
    let serialized = JSON.stringify([sessions,capabilities])
    if (serialized !== lastSessions) { send({ type: 'sessions', sessions, capabilities, machine: { name: os.hostname(), platform: process.platform, arch: process.arch, version: buildInfo?.version, revision: buildInfo?.revision } }); lastSessions = serialized }
  }
  let streamKey = (id: string, view?: string) => view ? `${id}:${view}` : id
  let disconnect = (key: string, release = true) => {
    opening.delete(key)
    let stream = streams.get(key); streams.delete(key)
    if (stream) { clearTimeout(stream.expiry); if (!stream.metadata) releasePermit(stream.connection); stream.peer.close() }
    let owner = stream?.owner ?? key.split(':')[0]
    if (release && ![...streams.values()].some(stream => stream.owner === owner) && ![...opening.keys()].some(key => key === owner || key.startsWith(`${owner}:`))) runtime.remote.disconnect(owner)
  }
  let disconnectViewer = (id: string) => {
    for (let key of opening.keys()) if (key === id || key.startsWith(`${id}:`)) opening.delete(key)
    for (let [key, stream] of streams) if (stream.owner === id) disconnect(key, false)
    runtime.remote.disconnect(id)
  }
  let extendPermit = (key: string) => { let stream = streams.get(key); if (!stream || stream.metadata || !streamPermits) return; clearTimeout(stream.expiry); stream.expires = Date.now() + 18000; stream.expiry = setTimeout(() => disconnect(key), 18000) }
  let signal = (to: string, payload: object, view?: string) => send({ type: 'signal', to, envelope: identity.seal(to, generation, { ...payload, ...(view ? { view } : {}) }) })
  let state = (key: string) => {
    let stream = streams.get(key)
    if (!stream) return
    let workspace = stream.metadata && stream.session ? runtime.remote.workspace(stream.session) : undefined
    stream.peer.send(JSON.stringify({ type: 'state', ...runtime.remote.state(), pane: stream.pane, ...(workspace ? { workspace } : {}) }))
  }
  let open = async (id: string, pane?: string, request?: string, switching = false, view?: string, sessionId?: string, metadata = false, quality?: RemoteStreamQuality) => {
    if (!allowed(id)) throw new Error('Access revoked')
    let key = streamKey(id, view)
    if (!streams.has(key) && !opening.has(key) && (metadata ? [...streams.values()].filter(stream => stream.metadata).length >= 8 : [...streams.values()].filter(stream => !stream.metadata).length + opening.size >= 8)) throw new Error('Viewer capacity reached')
    let previousPane = streams.get(key)?.pane
    let sameSession = switching && runtime.model.sessions.some(session => { let panes = session.windows.flatMap(window => window.panes); return panes.some(item => item.id === previousPane) && panes.some(item => item.id === pane) })
    disconnect(key, !view && !sameSession)
    let attempt = Symbol(); opening.set(key, attempt)
    let managingHost = metadata && !sessionId
    let selected = managingHost ? undefined : pane ?? (sessionId ? runtime.remote.workspace(sessionId)?.selection?.paneId : undefined) ?? runtime.model.sessions.find(session => !session.ephemeral)?.windows[0]?.panes[0]?.id
    let session = runtime.model.sessions.find(session => !session.ephemeral && session.windows.some(window => window.panes.some(pane => pane.id === selected)))
    if (!managingHost && (!selected || !session || sessionId && session.id !== sessionId)) { opening.delete(key); throw new Error('Session is no longer available') }
    let peer: Stream | undefined
    let connection = randomUUID()
    let offer: RTCSessionDescriptionInit | undefined
    let candidates: RTCIceCandidateInit[] = []
    let publishOffer = (sdp: RTCSessionDescriptionInit) => signal(id, { type: 'offer', sdp, ...(request ? { request, connection, trickle: true } : {}) }, view)
    let incoming = Promise.resolve()
    try {
      if (streamPermits && !metadata && selected) await permit(id, connection, selected)
      if (opening.get(key) !== attempt || !allowed(id) || stopped) { if (!metadata) releasePermit(connection); return }
      let options = {
      iceServers,
      quality,
      signal: (sdp: RTCSessionDescriptionInit) => {
        // Capture can produce an offer before its promise returns the stream.
        // Publish only after answer routing can find that stream.
        if (opening.get(key) === attempt) offer = sdp
        else if (peer && streams.get(key)?.peer === peer) publishOffer(sdp)
      },
      ...(request ? { candidate: (candidate: RTCIceCandidateInit) => {
        if (opening.get(key) === attempt) candidates.push(candidate)
        else if (peer && streams.get(key)?.peer === peer) signal(id, { type: 'candidate', candidate, request, connection }, view)
      } } : {}),
      data: (raw: string) => {
        let correlation: string | undefined
        incoming = incoming.then(async () => {
          if (streams.get(key)?.peer !== peer) return
          if (!allowed(id)) { disconnectViewer(id); return }
          let message = JSON.parse(raw)
          if (!message || typeof message !== 'object' || typeof message.type !== 'string') throw new Error('Invalid command')
          correlation = typeof message.request === 'string' && message.request.length <= 64 ? message.request : undefined
          let result: unknown
          if (message.type === 'state') { state(key); return }
          if (!metadata && message.type === 'switch' && typeof message.pane === 'string') { await open(id, message.pane, request, true, view, view ? session?.id : undefined); return }
          if (message.type === 'quality') {
            if (metadata || !selected) throw new Error('LIVE_VIEW_REQUIRED')
            if (!['auto', 'data-saver', 'quality'].includes(message.mode) || !['unknown', 'cellular', 'wifi'].includes(message.network)) throw new Error('INVALID_REQUEST')
            let result = await peer!.quality(remoteStreamQuality(message.mode, message.network))
            if (streams.get(key)?.peer === peer) peer!.send(JSON.stringify({ type: 'result', request: correlation, result }))
            return
          }
          if (allowed(id) !== 'control') throw new Error('Watch only access')
          if (view && session && ['acquire', 'renew', 'release'].includes(message.type) && message.session !== session.id) throw new Error('Session is no longer available')
          if (view && session && message.type === 'command') {
            let target = message.command?.args?.pane ?? message.command?.args?.tab
            if (!runtime.model.sessions.some(item => item.id === session.id && item.windows.some(window => window.panes.some(pane => pane.id === target)))) throw new Error('Session is no longer available')
          }
          if (message.type === 'fingerprint.inspect' || message.type === 'fingerprint.apply') {
            if (!authorized.get(id)?.owner) throw new Error('OWNER_REQUIRED')
            if (!fingerprintReady || !fingerprintSync || !selected || !session || metadata || message.pane !== selected || message.session !== session.id) throw new Error('TARGET_UNAVAILABLE')
            if (message.type === 'fingerprint.inspect') result = runtime.remote.inspectFingerprint(selected)
            else {
              if (typeof message.fingerprint !== 'string' || typeof message.settings !== 'string' || !Number.isSafeInteger(message.generation)) throw new Error('INVALID_REQUEST')
              let credentials = message.credentials
              if (credentials !== undefined && (!credentials || ![credentials.username,credentials.password].every(value => typeof value === 'string' && value.length > 0 && value.length <= 4096))) throw new Error('INVALID_REQUEST')
              await fingerprintSync.refresh()
              await runtime.remote.applyFingerprint(selected,message.fingerprint,message.settings,id,message.generation,credentials)
              result = runtime.remote.inspectFingerprint(selected)
            }
          }
          else if (message.type === 'rpc') {
            if (!authorized.get(id)?.owner) throw new Error('OWNER_REQUIRED')
            result = await runtime.remote.rpc(id, message as RemoteRPCRequest)
            advertise()
          }
          else if (message.type === 'acquire') result = runtime.remote.acquire(String(message.session), id, message.takeover === true)
          else if (message.type === 'renew') result = runtime.remote.renew(String(message.session), id, Number(message.generation))
          else if (message.type === 'release') { runtime.remote.release(String(message.session), id); result = { released: true } }
          else if (message.type === 'resume') { if (!selected) throw new Error('LIVE_VIEW_REQUIRED'); result = await runtime.remote.resume(id,Number(message.generation),selected,typeof message.episode === 'string' ? message.episode : undefined,correlation,Number(message.revision)); reportAttention() }
          else if (message.type === 'command') {
            // Messages run in order. Waiting for a page would hold back input and lease renewal.
            let command = message.command?.method === 'navigate' ? { ...message.command, args: { ...message.command.args, tab: message.command.args?.tab ?? message.command.args?.pane, waitUntil: 'none' } } : message.command
            result = await runtime.remote.command(id, Number(message.generation), command)
          }
          else if (message.type === 'text') { if (!selected) throw new Error('LIVE_VIEW_REQUIRED'); await runtime.remote.text(id, Number(message.generation), selected, message.text) }
          else if (message.type === 'resize') { if (!selected) throw new Error('LIVE_VIEW_REQUIRED'); result = await runtime.remote.resize(id, Number(message.generation), selected, message.width, message.height) }
          else if (message.type === 'input') {
            if (!selected) throw new Error('LIVE_VIEW_REQUIRED')
            let event = message.event
            if (!event || typeof event !== 'object') throw new Error('Invalid input')
            if (event.type?.startsWith('mouse')) {
              if (![event.x,event.y].every(value => Number.isFinite(value) && value >= 0 && value <= 8192)) throw new Error('Invalid pointer')
              if (event.type === 'mouseWheel' && ![event.deltaX,event.deltaY].every(value => Number.isFinite(value) && Math.abs(value) <= 8192)) throw new Error('Invalid scroll')
              if (event.button !== undefined && !['left','middle','right'].includes(event.button)) throw new Error('Invalid button')
            } else if (typeof event.keyCode !== 'string' || event.keyCode.length > 64) throw new Error('Invalid key')
            await runtime.remote.input(id, Number(message.generation), selected, Number(message.viewportGeneration), event)
          } else throw new Error('Remote command is not allowed')
          if (streams.get(key)?.peer !== peer) return
          peer!.send(JSON.stringify({ type: 'result', request: correlation, result }))
          for (let [otherKey, stream] of streams) if (stream.owner === id) state(otherKey)
        }).catch(error => {
          if (streams.get(key)?.peer !== peer) return
          let message = error instanceof Error ? error.message : ''
          let code = /^[A-Z][A-Z0-9_]{1,63}$/.test(message) ? message : message === 'Watch only access' ? 'WATCH_ONLY' : 'REMOTE_OPERATION_FAILED'
          peer!.send(JSON.stringify({ type: 'error', request: correlation, code, error: code === 'REMOTE_OPERATION_FAILED' ? 'Remote operation failed' : message, retryable: ['STALE_REVISION', 'CONTROL_HELD', 'CONTROL_EXPIRED', 'MANAGEMENT_UNAVAILABLE'].includes(code) }))
        })
      },
      closed: () => { if (streams.get(key)?.peer === peer) disconnect(key) },
      }
      peer = metadata ? await runtime.remote.manage(options) : await runtime.remote.capture(selected!, options)
    } catch (error) { if (!metadata) releasePermit(connection); if (opening.get(key) === attempt) opening.delete(key); throw error }
    try { if (streamPermits && !metadata && selected) await permit(id,connection,selected,true) } catch (error) { peer.close(); releasePermit(connection); if (opening.get(key) === attempt) opening.delete(key); throw error }
    if (opening.get(key) !== attempt || !allowed(id) || stopped || socket?.readyState !== WebSocket.OPEN) { if (!metadata) releasePermit(connection); peer.close(); return }
    opening.delete(key)
    streams.set(key, { owner: id, view, metadata, session: session?.id, peer, pane: selected, request, connection })
    extendPermit(key)
    if (offer) publishOffer(offer)
    for (let candidate of candidates) signal(id, { type: 'candidate', candidate, request, connection }, view)
  }
  let connect = () => {
    if (stopped) return
    let current = config(), url = new URL('/connect', current.url)
    fingerprintReady = false
    fingerprintSync = connectFingerprints(runtime.remote.fingerprints, url.origin, current.token, () => {
      if (!fingerprintReady) { fingerprintReady = true; advertise() }
    })
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    url.searchParams.set('host', hostId); url.searchParams.set('generation', generation)
    url.searchParams.set('protocol', '2')
    if (process.env.BMUX_HOST_INSTANCE) url.searchParams.set('instance',process.env.BMUX_HOST_INSTANCE)
    url.searchParams.set('key', Buffer.from(JSON.stringify(identity.publicKey)).toString('base64url'))
    socket = new WebSocket(url, { headers: { Authorization: `Bearer ${current.token}` }, maxPayload: 262144, handshakeTimeout: 10000 })
    socket.on('error', () => undefined)
    socket.on('message', raw => {
      void (async () => {
        let message = JSON.parse(raw.toString())
        if (message.type === 'activity-recorded') { runtime.activity.acknowledge(message.id); return }
        if (message.type === 'fingerprints-changed') { fingerprintSync?.changed(); return }
        if (message.type === 'ready') {
          if (message.fingerprints === 1) fingerprintSync?.ready(message.fingerprintNotifications === 1)
          accountRelay ??= startAccountRelay(runtime, current.url, current.token, hostId, generation, directory, runtime.remote.accountConfiguration); activitySupported = message.activityHooks === 1; iceServers = message.iceServers; streamPermits = message.streamPermits === true; backoff = 1000; lastSessions = ''; advertise(); reportActivity(); for (let item of attention.values()) item.acknowledged = false; reportAttention(); return }
        if (message.type === 'attention-recorded') { let item = attention.get(message.episode); if (item && item.target.revision === message.revision) item.acknowledged = true; return }
        if (message.type === 'stream-permit') { let pending = permits.get(message.request); if (pending) { clearTimeout(pending.timer); permits.delete(message.request); if (message.error) pending.reject(Object.assign(new Error(String(message.error)),{code:message.code})); else pending.resolve() } return }
        if (message.type === 'stream-revoked') { for (let [id, stream] of streams) if (stream.connection === message.connection) disconnect(id); return }
        if (message.type === 'authorized') {
          if (message.permission !== 'watch' && message.permission !== 'control') return
          if (authorized.get(message.id)?.permission === 'control' && message.permission === 'watch') runtime.remote.disconnect(message.id)
          authorized.set(message.id, { key: message.key, permission: message.permission, owner: message.owner === true }); return
        }
        if (message.type === 'revoked' || message.type === 'disconnected') { authorized.delete(message.id); disconnectViewer(message.id); return }
        if (message.type !== 'signal') return
        let envelope = message.envelope as RemoteEnvelope
        if (envelope.from !== message.from) throw new Error('Identity mismatch')
        let payload = verify(envelope)
        let view = typeof payload.view === 'string' && /^[a-zA-Z0-9:%_-]{1,128}$/.test(payload.view) ? payload.view : undefined
        if (payload.view !== undefined && !view) throw new Error('Invalid view')
        if (payload.type === 'session-previews') {
          try {
            if (!allowed(message.from)) throw new Error('Access revoked')
            if (typeof payload.session !== 'string' || typeof payload.request !== 'string' || payload.request.length > 64) throw new Error('Invalid preview request')
            if (!Array.isArray(payload.panes) || payload.panes.length > 100 || !payload.panes.every(pane => typeof pane === 'string' && pane.length <= 128)) throw new Error('Invalid preview panes')
            let requested = new Set(payload.panes)
            if (previewing.has(message.from) || previewing.size >= 4) throw new Error('Preview capacity reached')
            let key = payload.key as JsonWebKey
            if (key?.kty !== 'OKP' || key.crv !== 'X25519' || typeof key.x !== 'string' || key.x.length > 64) throw new Error('Invalid preview key')
            previewing.add(message.from)
            try {
              let current = socket, previews = await runtime.remote.previews(payload.session)
              for (let [pane, snapshot] of Object.entries(previews)) {
                if (!requested.has(pane)) continue
                let preview = await encryptRemotePreview(key, snapshot)
                if (socket !== current || current?.readyState !== WebSocket.OPEN || !allowed(message.from) || !runtime.model.sessions.some(session => session.id === payload.session && session.windows.some(window => window.panes.some(item => item.id === pane)))) return
                // Await each write so larger sessions stay within relay backpressure limits.
                await new Promise<void>((resolve, reject) => current.send(JSON.stringify({ type: 'signal', to: message.from, envelope: identity.seal(message.from, generation, { type: 'session-preview', request: payload.request, pane, preview }) }), error => error ? reject(error) : resolve()))
              }
              if (socket === current && allowed(message.from)) signal(message.from, { type: 'session-previews-complete', request: payload.request })
            } finally { previewing.delete(message.from) }
          } catch (error) { signal(message.from, { type: 'error', request: payload.request, error: error instanceof Error ? error.message : 'Unable to load previews' }) }
        }
        else if (payload.type === 'close-page') {
          try {
            if (allowed(message.from) !== 'control') throw new Error('Watch only access')
            if (typeof payload.session !== 'string' || typeof payload.pane !== 'string') throw new Error('Invalid page')
            let watching = [...streams].filter(([, stream]) => stream.pane === payload.pane).map(([key, stream]) => ({ key, ...stream }))
            let result = await runtime.remote.closePage(payload.session, payload.pane)
            if (result.cancelled) throw new Error('Page closing canceled')
            let next = runtime.model.sessions.find(session => session.id === payload.session)?.windows.flatMap(window => window.panes)[0]
            for (let viewer of watching) {
              if (viewer.view) { if (viewer.metadata && next) { viewer.pane = next.id; streams.get(viewer.key)!.pane = next.id; state(viewer.key) } else disconnect(viewer.key); continue }
              if (next) { try { await open(viewer.owner, next.id, viewer.request, true) } catch { disconnect(viewer.key) } }
            }
            advertise()
            signal(message.from, { type: 'page-closed', request: payload.request })
          } catch (error) { signal(message.from, { type: 'error', request: payload.request, error: error instanceof Error ? error.message : 'Unable to close page' }) }
        }
        else if (payload.type === 'close-session') {
          try {
            if (allowed(message.from) !== 'control') throw new Error('Watch only access')
            if (typeof payload.session !== 'string') throw new Error('Invalid session')
            let result = await runtime.remote.closeSession(payload.session)
            if (result.cancelled) throw new Error('Session closing canceled')
            signal(message.from, { type: 'session-closed', request: payload.request })
            advertise()
          } catch (error) { signal(message.from, { type: 'error', request: payload.request, error: error instanceof Error ? error.message : 'Unable to close session' }) }
        }
        else if (payload.type === 'open' || payload.type === 'manage') { try {
          let managing = payload.type === 'manage'
          let session = runtime.model.sessions.find(session => !session.ephemeral && session.id === payload.session)
          let pane = payload.type === 'open' ? session?.windows.flatMap(window => window.panes).find(pane => pane.id === payload.pane) : undefined
          if (payload.session !== undefined && !session || !managing && !pane) throw new Error('Session is no longer available')
          if (managing && !session && !authorized.get(message.from)?.owner) throw new Error('OWNER_REQUIRED')
          if (managing && !session && (typeof payload.request !== 'string' || !/^[a-f0-9-]{36}$/.test(payload.request))) throw new Error('INVALID_REQUEST')
          let quality: RemoteStreamQuality | undefined
          if (payload.quality !== undefined) {
            let requested = payload.quality as { mode?: unknown; network?: unknown }
            if (!requested || !['auto', 'data-saver', 'quality'].includes(String(requested.mode)) || !['unknown', 'cellular', 'wifi'].includes(String(requested.network))) throw new Error('INVALID_REQUEST')
            quality = remoteStreamQuality(requested.mode as RemoteStreamQuality['mode'], requested.network as RemoteStreamQuality['network'])
          }
          await open(message.from, pane?.id, typeof payload.request === 'string' && payload.request.length <= 64 ? payload.request : undefined, false, view, session?.id, managing, quality)
        } catch (error) { signal(message.from, { type: 'error', request: payload.request, error: error instanceof Error ? error.message : 'Unable to watch' }, view) } }
        else if (payload.type === 'answer' || payload.type === 'candidate') {
          let stream = streams.get(streamKey(message.from, view))
          if (!stream || stream.request && (payload.request !== stream.request || payload.connection !== stream.connection)) return
          if (payload.type === 'answer') stream.peer.answer(payload.sdp as RTCSessionDescriptionInit)
          else if (stream.request) stream.peer.candidate(payload.candidate as RTCIceCandidateInit)
        }
        else if (payload.type === 'close') disconnect(streamKey(message.from, view))
      })().catch(() => undefined)
    })
    socket.on('close', () => {
      accountRelay?.close(); accountRelay = undefined
      fingerprintSync?.close(); fingerprintReady = false
      for (let pending of permits.values()) { clearTimeout(pending.timer); pending.reject(new Error('Relay disconnected')) } permits.clear()
      opening.clear()
      for (let id of streams.keys()) disconnect(id)
      if (!stopped) { retry = setTimeout(() => { try { connect() } catch { close() } }, backoff); backoff = Math.min(backoff * 2, 30000) }
    })
  }
  let usage = () => {
    let now = Date.now(), nextDay = new Date(now).toISOString().slice(0, 10)
    let active = [...jobs.values()].filter(job => !job.result).length
    if (nextDay !== day) {
      send({ type: 'usage', day, sequence: ++sequence, started, succeeded, failed, active, browserMs })
      day = nextDay; started = 0; succeeded = 0; failed = 0; browserMs = 0
    }
    if (active) browserMs += now - lastUsage
    lastUsage = now
    send({ type: 'usage', day, sequence: ++sequence, started, succeeded, failed, active, browserMs })
  }
  let attentionFailed = false
  let timer = setInterval(() => {
    usage()
    advertise()
    try {
      reportAttention()
      attentionFailed = false
    } catch (error) {
      if (!attentionFailed) console.warn('bmux: Could not report attention requests', error)
      attentionFailed = true
    }
    reportActivity()
    try { for (let [id, stream] of streams) {
      if (!allowed(stream.owner)) { disconnectViewer(stream.owner); continue }
      state(id)
      if (streamPermits && !stream.metadata && stream.pane && !stream.renewing) {
        stream.renewing = true
        void permit(stream.owner,stream.connection,stream.pane,true).then(() => { if (streams.get(id) === stream) extendPermit(id) }).catch(() => { if (streams.get(id) === stream) disconnect(id) }).finally(() => { stream.renewing = false })
      }
    } } catch { for (let id of streams.keys()) disconnect(id) }
  }, 5000)
  let close = () => { fingerprintSync?.close(); runtime.remote.fingerprints.disconnect(); accountRelay?.close(); opening.clear(); usage(); stopped = true; clearInterval(timer); clearTimeout(retry); for (let id of streams.keys()) disconnect(id); socket?.close() }
  let unsubscribeActivity = runtime.activity.subscribe(reportActivity)
  // A command's reply precedes its navigation. Send loading changes and the new address as they land.
  let unsubscribeNavigation = runtime.remote.onNavigate(loadingPane => {
    for (let [id, stream] of streams) {
      if (!allowed(stream.owner) || loadingPane && !stream.metadata && stream.pane !== loadingPane) continue
      try { state(id) } catch { disconnect(id) }
    }
  })
  connect()
  return {
    close: () => { unsubscribeActivity(); unsubscribeNavigation(); close() },
    status: () => ({ hostId, generation, service: initial.service, publicKey: identity.publicKey, fingerprint: identity.id, connected: socket?.readyState === WebSocket.OPEN }),
    job: (id: string, attempt: string, result?: 'succeeded' | 'failed') => {
      if (!id || id.length > 256 || !attempt || attempt.length > 256) throw new Error('Invalid job identity')
      usage()
      for (let [key, value] of jobs) if (value.result && value.at < Date.now() - 86400000) jobs.delete(key)
      let key = JSON.stringify([id, attempt]), job = jobs.get(key)
      if (!job && jobs.size >= 10000) throw new Error('Job reporting capacity reached')
      if (!job) { if (result) throw new Error('Job has not started'); jobs.set(key, { at: Date.now() }); started++ }
      else if (result && !job.result) { job.result = result; if (result === 'succeeded') succeeded++; else failed++ }
      usage()
      return { recorded: true }
    },
  }
}
