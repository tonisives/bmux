import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { Pool } from 'pg'
import { WebSocketServer, WebSocket } from 'ws'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { notifyDisconnected } from './peer-disconnect'
import { createHostPresence } from './host-presence'
import { googleAccessIdentity } from './google-auth'
import { createStreamLeases } from './stream-leases'
import type { RemoteMachine } from '../src/shared/remote-sessions'
import { createMobileAuth, type LoginContext } from './mobile-auth'
import type { RemoteCapabilities } from '../src/shared/remote-management'
import { recordHostAttention } from './attention-records'
import { fingerprintCatalog } from './fingerprints'
import { createActivityHooks } from './activity-hooks'

let required = (name: string) => { let value = process.env[name]; if (!value) throw new Error(`${name} is required`); return value }
let publicOrigin = new URL(required('BMUX_PUBLIC_ORIGIN')).origin
if (!publicOrigin.startsWith('https://') && !publicOrigin.startsWith('http://127.0.0.1:')) throw new Error('BMUX_PUBLIC_ORIGIN requires HTTPS')
let audience = required('BMUX_GOOGLE_CLIENT_ID')
let turnSecret = required('BMUX_TURN_SECRET')
let turnUrls = required('BMUX_TURN_URLS').split(',')
let pool = new Pool({ connectionString: required('DATABASE_URL'), max: 4 })
// pg removes failed idle clients; handling this event keeps the relay alive.
pool.on('error', error => console.error('Idle database connection lost', { code: (error as Error & { code?: string }).code }))
let activityHooks = createActivityHooks(pool)
let managed = process.env.BMUX_MANAGED_BILLING === 'true'
let leases = createStreamLeases(pool, managed)
let ready = false, stopped = false
let initialize = async () => {
  let schema = await fs.readFile(new URL('./schema.sql', import.meta.url), 'utf8') + await fs.readFile(new URL('./mobile-auth.sql', import.meta.url), 'utf8')
  let retryable = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'ENETUNREACH', 'EHOSTUNREACH', '57P03', '53300'])
  while (!stopped) {
    try { await pool.query(schema); ready = true; return }
    catch (error) {
      if (!retryable.has((error as { code?: string }).code ?? '')) throw error
      await new Promise(resolve => setTimeout(resolve, 3000))
    }
  }
}
let googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))
let digest = (value: string) => createHash('sha256').update(value).digest('hex')
let keyId = (key: { kty?: string; crv?: string; x?: string }) => {
  if (key.kty !== 'OKP' || key.crv !== 'Ed25519' || typeof key.x !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(key.x)) throw new Error('Invalid public key')
  return digest(key.x)
}
type ListedSession = { canClose?: boolean; canClosePages?: boolean; id: string; name: string; lastActivityAt?: number; panes: { id: string; title: string }[] }
type Peer = { socket: WebSocket; owner: string; id: string; role: 'host' | 'viewer'; service?: string; generation?: string; key: unknown; alive: boolean; fingerprintsPending?: boolean; iceExpiresAt?: number; sessions?: ListedSession[]; machine?: RemoteMachine; tokenHash?: string; nativeSession?: string; capabilities?: RemoteCapabilities; kind?: string }
let peers = new Map<string, Peer>()
let registeringHosts = new Set<string>()
let tickets = new Map<string, { owner: string; id: string; key: unknown; expires: number; desktop: boolean; tokenHash: string; nativeSession?: string }>()
let revokedWebLogins = new Map<string, number>()
let mobileAuth = createMobileAuth({ pool, origin: publicOrigin, googleClientId: audience, revoked: session => {
  for (let [ticket, value] of tickets) if (value.nativeSession === session) tickets.delete(ticket)
  for (let peer of peers.values()) if (peer.nativeSession === session) peer.socket.close(1008, 'Session revoked')
}, webRevoked: tokenHash => {
  revokedWebLogins.set(tokenHash, Date.now() + 30000)
  for (let [ticket, value] of tickets) if (value.tokenHash === tokenHash) tickets.delete(ticket)
  for (let peer of peers.values()) if (peer.role === 'viewer' && peer.tokenHash === tokenHash) peer.socket.terminate()
} })
let send = (peer: Peer, value: unknown) => { if (peer.socket.readyState !== WebSocket.OPEN || peer.socket.bufferedAmount >= 262144) return false; peer.socket.send(JSON.stringify(value)); return true }
let notifyFingerprints = (host: Peer) => {
  host.fingerprintsPending = !send(host, { type: 'fingerprints-changed' })
}
let fingerprints = fingerprintCatalog(pool, owner => {
  for (let peer of peers.values()) {
    if (peer.role === 'host' && peer.owner === owner) notifyFingerprints(peer)
  }
})
let permission = async (user: string, host: Peer): Promise<'watch' | 'control' | undefined> => {
  if (user === host.owner) return 'control'
  if (host.kind === 'included') return undefined
  let result = await pool.query('SELECT permission FROM bmux_grants WHERE service=$1 AND user_id=$2', [host.service, user])
  return result.rows[0]?.permission
}
let visibleHosts = async (owner: string) => {
  let granted = await pool.query('SELECT service,permission FROM bmux_grants WHERE user_id=$1', [owner])
  let accessByService = new Map<string, 'watch' | 'control'>(granted.rows.map(row => [row.service, row.permission]))
  let hosts = []
  for (let host of peers.values()) {
    if (host.role !== 'host') continue
    if (host.kind === 'included' && (!host.capabilities?.management || host.capabilities.sessionCreate || host.capabilities.pageCreate)) continue
    let access = owner === host.owner ? 'control' : accessByService.get(host.service!)
    if (access) hosts.push({ id: host.id, generation: host.generation, service: host.service, machine: host.machine, key: host.key, permission: access, owner: owner === host.owner, sessions: host.sessions ?? [], capabilities: host.capabilities ?? {} })
  }
  return hosts
}
let publish = async () => {
  for (let viewer of peers.values()) if (viewer.role === 'viewer') send(viewer, { type: 'hosts', hosts: await visibleHosts(viewer.owner) })
}
let body = async (request: http.IncomingMessage) => {
  let text = ''
  for await (let chunk of request) { text += chunk; if (text.length > 131072) throw new Error('Request too large') }
  return JSON.parse(text || '{}')
}
let ice = (id: string) => {
  let expires = Math.floor(Date.now() / 1000) + 600, username = `${expires}:${id}`
  return { iceExpiresAt: expires * 1000, iceServers: [{ urls: turnUrls, username, credential: createHmac('sha1', turnSecret).update(username).digest('base64') }] }
}
let refreshIce = (peer: Peer) => {
  if ((peer.iceExpiresAt ?? 0) > Date.now() + 120000) return
  let configuration = ice(peer.id)
  // Running hosts already accept ready messages; renewal does not replace their streams.
  if (send(peer, { type: 'ready', id: peer.id, ...configuration, streamPermits: true, activityHooks: 1, fingerprints: 1, fingerprintNotifications: 1 })) peer.iceExpiresAt = configuration.iceExpiresAt
}
let server = http.createServer((request, response) => {
  let connectionDeadline = Date.now() + 30000
  let json = (status: number, value: unknown) => { response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); response.end(JSON.stringify(value)) }
  void (async () => {
    let url = new URL(request.url ?? '/', publicOrigin)
    if (!ready) { json(503, { error: 'Service starting' }); return }
    if (request.method === 'GET' && url.pathname === '/health') { await pool.query('SELECT 1'); json(200, { ok: true }); return }
    if (request.method === 'GET' && url.pathname === '/api/config') { json(200, { googleClientId: audience, appleEnabled: mobileAuth.appleEnabled }); return }
    if (url.pathname === '/api/host/fingerprints' && ['GET','POST'].includes(request.method ?? '')) {
      let token = request.headers.authorization?.match(/^Bearer (\S+)$/)?.[1]
      if (!token) throw new Error('Invalid enrollment')
      let { rows } = await pool.query('SELECT owner FROM bmux_services WHERE token_hash=$1 AND NOT revoked', [digest(token)])
      let owner = rows[0]?.owner
      if (!owner) throw new Error('Invalid enrollment')
      if (request.method === 'GET') { json(200, await fingerprints.list(owner)); return }
      let input = await body(request)
      if (input?.owner !== owner) throw new Error('Enrollment changed')
      let result = await fingerprints.change(owner, input.change)
      json(result.status,result.body); return
    }
    let authentication: LoginContext | undefined
    let protectedFlow = request.method === 'POST' && ['/api/auth/mobile/exchange','/api/auth/mobile/refresh','/api/auth/mobile/password','/api/auth/apple/callback'].includes(url.pathname)
    if (!['GET','HEAD'].includes(request.method ?? '') && request.headers.origin !== publicOrigin && !protectedFlow) {
      authentication = await mobileAuth.authenticate(request)
      if (!authentication.nativeSession) throw new Error('Invalid origin')
    }
    if (await mobileAuth.route(request,response,url,()=>body(request))) return
    if (request.method === 'POST' && url.pathname === '/api/login') {
      let { credential, accessToken } = await body(request)
      let owner: string | undefined, email: string | undefined, name = '', reauthenticated = false
      if (typeof credential === 'string') {
        let { payload } = await jwtVerify(credential, googleKeys, { issuer: ['https://accounts.google.com', 'accounts.google.com'], audience, maxTokenAge: '1h' })
        reauthenticated = await mobileAuth.googleReauthentication(request,payload)
        if (payload.email_verified === true && typeof payload.sub === 'string' && typeof payload.email === 'string') { owner = payload.sub; email = payload.email; name = typeof payload.name === 'string' ? payload.name : '' }
      } else if (typeof accessToken === 'string' && accessToken.length <= 4096) {
        let identity = await googleAccessIdentity(accessToken, audience)
        owner = identity.owner; email = identity.email; name = identity.name
      }
      if (!owner || !email) throw new Error('Invalid login')
      await pool.query('INSERT INTO bmux_accounts(owner,email,name) VALUES($1,$2,$3) ON CONFLICT(owner) DO UPDATE SET email=excluded.email,name=excluded.name,updated_at=now()', [owner,email,name])
      let token = randomBytes(32).toString('hex')
      await pool.query("INSERT INTO bmux_logins(token_hash,owner,expires) VALUES ($1,$2,now()+interval '30 days')", [digest(token), owner])
      await mobileAuth.recordGoogleLogin(digest(token),owner,reauthenticated)
      response.setHeader('Set-Cookie', `bmux_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000${publicOrigin.startsWith('https:') ? '; Secure' : ''}`)
      mobileAuth.clearGoogleReauthentication(response)
      json(200, { ok: true }); return
    }
    if (url.pathname.startsWith('/api/')) {
      let auth = authentication ?? await mobileAuth.authenticate(request), owner = auth.owner
      if (auth.nativeSession && !['/api/me','/api/hosts','/api/connect','/api/streams','/api/streams/disconnect'].includes(url.pathname)) throw new Error('Native operation unavailable')
      if (url.pathname === '/api/fingerprints' && request.method === 'GET') { json(200, await fingerprints.list(owner)); return }
      if (url.pathname === '/api/fingerprints' && request.method === 'POST') {
        let result = await fingerprints.change(owner,await body(request))
        json(result.status,result.body); return
      }
      if (url.pathname === '/api/hooks' || url.pathname.startsWith('/api/hooks/')) { json(200,await activityHooks.api(owner,request.method ?? 'GET',url.pathname,['POST','PATCH'].includes(request.method ?? '') ? await body(request) : {})); return }
      if (request.method === 'GET' && url.pathname === '/api/me') { let user = (await pool.query('SELECT email,name FROM bmux_accounts WHERE owner=$1', [owner])).rows[0]; json(200, { owner, ...user, pro: !!(await pool.query('SELECT 1 FROM bmux_entitlements WHERE owner=$1 AND expires>now()', [owner])).rowCount, entitlement:await leases.status(owner) }); return }
      if (request.method === 'GET' && url.pathname === '/api/streams') { json(200, (await leases.list(owner)).map(view => ({...view,session:peers.get(view.host)?.sessions?.find(session=>session.panes.some(pane=>pane.id===view.pane))?.id}))); return }
      if (request.method === 'POST' && url.pathname === '/api/streams/disconnect') {
        let { connection } = await body(request)
        if (typeof connection !== 'string') throw new Error('Invalid connection')
        let lease = await leases.revoke(owner, connection)
        if (lease) { let host = peers.get(lease.host); if (host?.generation === lease.generation) send(host, { type: 'stream-revoked', connection }) }
        json(200, { ok: true }); return
      }
      if (request.method === 'GET' && url.pathname === '/api/hosts') { json(200, await visibleHosts(owner)); return }
      if (request.method === 'GET' && url.pathname === '/api/services') {
        let result = await pool.query("SELECT id,revoked FROM bmux_services WHERE owner=$1 AND kind='standard' ORDER BY id", [owner])
        json(200, result.rows); return
      }
      if (request.method === 'POST' && url.pathname === '/api/services') {
        if (!await leases.active(owner)) { json(402, { error: 'Activate relay before connecting a computer' }); return }
        let { service } = await body(request)
        if (typeof service !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(service)) { json(400, { error: 'Use lowercase letters, numbers and hyphens for the service name' }); return }
        let key = randomBytes(32).toString('hex')
        let created = await pool.query('INSERT INTO bmux_services (id,owner,token_hash) VALUES ($1,$2,$3) ON CONFLICT (id) DO NOTHING RETURNING id', [service, owner, digest(key)])
        if (!created.rowCount) { json(409, { error: 'Service name unavailable' }); return }
        json(200, { service, key, url: publicOrigin }); return
      }
      if (request.method === 'POST' && url.pathname === '/api/services/revoke') {
        let { service } = await body(request)
        let changed = await pool.query("UPDATE bmux_services SET revoked=true WHERE id=$1 AND owner=$2 AND kind='standard' RETURNING id", [service, owner])
        if (!changed.rowCount) throw new Error('Service unavailable')
        for (let peer of peers.values()) if (peer.role === 'host' && peer.service === service && peer.owner === owner) peer.socket.close(1008, 'Revoked')
        json(200, { ok: true }); return
      }
      if (request.method === 'POST' && url.pathname === '/api/services/rotate') {
        let { service } = await body(request), key = randomBytes(32).toString('hex')
        let changed = await pool.query("UPDATE bmux_services SET token_hash=$1 WHERE id=$2 AND owner=$3 AND NOT revoked AND kind='standard' RETURNING id", [digest(key), service, owner])
        if (!changed.rowCount) { json(404, { error: 'Service not found' }); return }
        for (let peer of peers.values()) if (peer.role === 'host' && peer.service === service && peer.owner === owner) peer.socket.close(1008, 'Key rotated')
        json(200, { service, key }); return
      }
      if (request.method === 'GET' && url.pathname === '/api/grants') {
        let result = await pool.query('SELECT g.service,g.user_id,g.permission FROM bmux_grants g JOIN bmux_services s ON s.id=g.service WHERE s.owner=$1 ORDER BY g.service,g.user_id', [owner])
        json(200, result.rows); return
      }
      if (request.method === 'POST' && url.pathname === '/api/grants') {
        let { service, user, permission: access } = await body(request)
        if (typeof user !== 'string' || !/^[0-9]{1,32}$/.test(user) || !['watch', 'control', null].includes(access)) { json(400, { error: 'Enter a valid account ID and permission' }); return }
        let found = await pool.query("SELECT revoked FROM bmux_services WHERE id=$1 AND owner=$2 AND kind='standard'", [service, owner])
        if (!found.rowCount || user === owner || (access && found.rows[0].revoked)) { json(400, { error: 'Choose an active service and another account' }); return }
        if (access) await pool.query('INSERT INTO bmux_grants (service,user_id,permission) VALUES ($1,$2,$3) ON CONFLICT (service,user_id) DO UPDATE SET permission=excluded.permission', [service, user, access])
        else await pool.query('DELETE FROM bmux_grants WHERE service=$1 AND user_id=$2', [service, user])
        for (let peer of peers.values()) if (peer.role === 'viewer' && peer.owner === user) for (let host of peers.values()) if (host.role === 'host' && host.service === service) send(host, { type: access ? 'authorized' : 'revoked', id: peer.id, key: peer.key, permission: access })
        void publish().catch(() => undefined)
        json(200, { ok: true }); return
      }
      if (request.method === 'POST' && url.pathname === '/api/connect') {
        let { publicKey } = await body(request), id = keyId(publicKey)
        let found = await pool.query('SELECT owner,revoked FROM bmux_devices WHERE id=$1', [id])
        if (found.rowCount && (found.rows[0].owner !== owner || found.rows[0].revoked)) throw new Error('Device revoked')
        await pool.query('INSERT INTO bmux_devices (id,owner,public_key) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [id, owner, { kty: publicKey.kty, crv: publicKey.crv, x: publicKey.x }])
        await mobileAuth.bindDevice(auth,id)
        let ticket = randomBytes(32).toString('hex')
        if (tickets.size >= 10000) throw new Error('Connection capacity reached')
        if (connectionDeadline <= Date.now() || revokedWebLogins.has(auth.tokenHash)) throw new Error('Session revoked')
        tickets.set(ticket, { owner, id, key: publicKey, expires: connectionDeadline, tokenHash: auth.tokenHash, nativeSession: auth.nativeSession, desktop: !auth.nativeSession && request.headers['x-bmux-desktop'] === '1' })
        json(200, { ticket, ...ice(id) }); return
      }
      if (request.method === 'GET' && url.pathname === '/api/usage') {
        let result = await pool.query("SELECT u.service,sum(u.started)::float AS started,sum(u.succeeded)::float AS succeeded,sum(u.failed)::float AS failed,sum(u.browser_ms)::float AS browser_ms FROM bmux_usage u JOIN bmux_services s ON s.id=u.service WHERE s.owner=$1 AND u.day>=CURRENT_DATE-29 GROUP BY u.service", [owner])
        json(200, result.rows); return
      }
      if (request.method === 'POST' && url.pathname === '/api/revoke') {
        let { id } = await body(request)
        await pool.query('UPDATE bmux_devices SET revoked=true WHERE id=$1 AND owner=$2', [id, owner])
        if (peers.get(id)?.owner !== owner) { json(200, { ok: true }); return }
        peers.get(id)?.socket.close(1008, 'Revoked')
        for (let peer of peers.values()) if (peer.role === 'host' && await permission(owner, peer)) send(peer, { type: 'revoked', id })
        json(200, { ok: true }); return
      }
      json(404, { error: 'Not found' }); return
    }
    if (request.method !== 'GET') { json(404, { error: 'Not found' }); return }
    let filename = ['/', '/nodes'].includes(url.pathname) ? 'index.html' : url.pathname.slice(1)
    if (!/^(index\.html|assets\/[A-Za-z0-9_.-]+)$/.test(filename)) { json(404, { error: 'Not found' }); return }
    let file = await fs.readFile(path.join(import.meta.dirname, 'dist', filename))
    let nonce = randomBytes(18).toString('base64')
    if (filename === 'index.html') file = Buffer.from(file.toString().replace('<head>', `<head><meta name="csp-nonce" content="${nonce}">`))
    response.writeHead(200, { 'Content-Type': filename.endsWith('.js') ? 'text/javascript' : filename.endsWith('.css') ? 'text/css' : 'text/html', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Content-Security-Policy': `default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; frame-src https://accounts.google.com; connect-src 'self' https://accounts.google.com; img-src 'self' https://cdn.digthree.tonis.dev; style-src 'self' 'nonce-${nonce}' https://accounts.google.com; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'` })
    response.end(file)
  })().catch(() => json(401, { error: 'Request unavailable or unauthorized' }))
})
let sockets = new WebSocketServer({ noServer: true, maxPayload: 262144 })
server.on('upgrade', (request, socket, head) => {
  void (async () => {
    if (!ready) throw new Error('Service starting')
    let url = new URL(request.url ?? '/', publicOrigin)
    if (peers.size >= 10000) throw new Error('Connection capacity reached')
    if (url.pathname !== '/connect') throw new Error('Invalid endpoint')
    let peer: Omit<Peer, 'socket'>
    let presence: ReturnType<typeof createHostPresence> | undefined
    let token = request.headers.authorization?.replace(/^Bearer /, '')
    if (token) {
      let found = await pool.query('SELECT id,owner,public_key,kind FROM bmux_services WHERE token_hash=$1 AND NOT revoked', [digest(token)])
      if (!found.rowCount) throw new Error('Invalid enrollment')
      let id = url.searchParams.get('host'), generation = url.searchParams.get('generation')
      if (!id || !generation || !/^[a-f0-9-]{36}$/.test(id) || !/^[a-f0-9-]{36}$/.test(generation) || peers.has(id) || registeringHosts.has(id)) throw new Error('Invalid host identity')
      let supplied = url.searchParams.get('key')
      let key = supplied ? JSON.parse(Buffer.from(supplied, 'base64url').toString()) : found.rows[0].public_key
      if (!key) throw new Error('Host key required')
      keyId(key)
      let instance = url.searchParams.get('instance')
      if (instance !== null && !/^[a-f0-9-]{36}$/.test(instance) || found.rows[0].kind === 'included' && !instance) throw new Error('Invalid runtime instance')
      peer = { owner: found.rows[0].owner, id, role: 'host', service: found.rows[0].id, generation, key, alive: true, kind:found.rows[0].kind }
      if (managed && url.searchParams.get('protocol') !== '2') throw new Error('Update this host to connect to managed relay')
      presence = createHostPresence(pool, { id, service: found.rows[0].id, owner: peer.owner, generation, instance, tokenHash: digest(token) })
    } else {
      let ticket = url.searchParams.get('ticket') ?? '', enrollment = tickets.get(ticket)
      tickets.delete(ticket)
      if (!enrollment || enrollment.expires <= Date.now()) throw new Error('Invalid ticket')
      if (request.headers.origin !== publicOrigin && !(enrollment.desktop && (request.headers.origin === 'null' || request.headers.origin === 'file://')) && !(enrollment.nativeSession && request.headers.origin === undefined)) throw new Error('Invalid origin')
      let authenticated = await pool.query('SELECT l.owner,a.session_id,s.revoked,s.expires FROM bmux_logins l LEFT JOIN bmux_mobile_access a ON a.token_hash=l.token_hash LEFT JOIN bmux_mobile_sessions s ON s.id=a.session_id WHERE l.token_hash=$1 AND l.owner=$2 AND l.expires>now()', [enrollment.tokenHash,enrollment.owner])
      let session = authenticated.rows[0]
      if (!session || enrollment.nativeSession && (session.session_id !== enrollment.nativeSession || session.revoked || new Date(session.expires).getTime() <= Date.now())) throw new Error('Session revoked')
      if (enrollment.nativeSession && !(await pool.query('SELECT 1 FROM bmux_mobile_devices WHERE device_id=$1 AND session_id=$2', [enrollment.id,enrollment.nativeSession])).rowCount) throw new Error('Device unbound')
      let device = await pool.query('SELECT id FROM bmux_devices WHERE id=$1 AND owner=$2 AND NOT revoked', [enrollment.id, enrollment.owner])
      if (!device.rowCount) throw new Error('Device revoked')
      if (enrollment.expires <= Date.now() || revokedWebLogins.has(enrollment.tokenHash)) throw new Error('Session revoked')
      peers.get(enrollment.id)?.socket.close(1000, 'Reconnected')
      peer = { owner: enrollment.owner, id: enrollment.id, role: 'viewer', key: enrollment.key, alive: true, tokenHash: enrollment.tokenHash, nativeSession: enrollment.nativeSession }
    }
    let attach = (connection: WebSocket) => {
      let current: Peer = { ...peer, socket: connection }
      let sessionReport = Promise.resolve(true)
      peers.set(current.id, current)
      connection.on('pong', () => {
        if (peers.get(current.id) !== current || connection.readyState !== WebSocket.OPEN) return
        current.alive = true
        if (current.fingerprintsPending) notifyFingerprints(current)
        if (presence) void presence.heartbeat().then(active => {
          if (!active) connection.close(1008, 'Host registration required')
        }).catch(() => connection.close(1011, 'Presence unavailable'))
      })
      refreshIce(current)
      void publish().catch(() => undefined)
      connection.on('message', raw => {
        void (async () => {
          let message = JSON.parse(raw.toString())
          if ((message.type === 'stream-acquire' || message.type === 'stream-renew') && current.role === 'host') {
            if (typeof message.request !== 'string' || message.request.length > 64 || typeof message.connection !== 'string' || !/^[a-f0-9-]{36}$/.test(message.connection) || typeof message.pane !== 'string' || message.pane.length > 128) throw new Error('Invalid stream permit')
            let viewer = peers.get(message.viewer)
            try {
              if (viewer?.role !== 'viewer' || !await permission(viewer.owner, current)) throw new Error('Access revoked')
              let permit = await leases.acquire({ owner: current.owner, host: current.id, generation: current.generation!, viewer: viewer.id, connection: message.connection, pane: message.pane },message.type === 'stream-renew')
              send(current, { type: 'stream-permit', request: message.request, ...permit })
            } catch (error) { let text=error instanceof Error ? error.message : ''; send(current, { type: 'stream-permit', request: message.request, code:text.startsWith('Both live')?'STREAM_LIMIT_REACHED':text.startsWith('Connect relay')?'RELAY_REQUIRED':'STREAM_UNAVAILABLE', error: /^(Both live|Connect relay|Access revoked|Invalid stream)/.test(text) ? text : 'Stream permit unavailable' }) }
            return
          }
          if (message.type === 'stream-release' && current.role === 'host') { if (typeof message.connection !== 'string') throw new Error('Invalid connection'); await leases.release(current.id,current.generation!,message.connection); return }
          if (message.type === 'activity' && current.role === 'host') { await activityHooks.record({owner:current.owner,id:current.id,service:current.service!,generation:current.generation!},message.event); send(current,{type:'activity-recorded',id:message.event.id}); return }
          if (message.type === 'attention' && current.role === 'host') {
            // On reconnect a host can replay an alert immediately after its session list.
            if (!await sessionReport || connection.readyState !== WebSocket.OPEN) return
            send(current,await recordHostAttention(pool,{...current,service:current.service!,generation:current.generation!},message)); return
          }
          if (message.type === 'attention-resolved' && current.role === 'host') { if (current.capabilities?.verifiedAttention) throw new Error('Use verified attention outcomes'); await pool.query("UPDATE bmux_attention SET resolved_at=now(),status='resolved',revision=revision+1 WHERE service=$1 AND host=$2 AND generation=$3 AND episode=$4 AND resolved_at IS NULL", [current.service,current.id,current.generation,message.episode]); send(current,{ type:'attention-resolved', episode:message.episode }); return }
          if (message.type === 'signal') {
            let target = peers.get(message.to)
            if (!target || target.role === current.role) throw new Error('Invalid route')
            let host = current.role === 'host' ? current : target
            let viewer = current.role === 'viewer' ? current : target
            let access = await permission(viewer.owner, host)
            if (!access) { send(current, { type: 'signal-error', to: target.id, error: 'Access revoked' }); return }
            refreshIce(host); refreshIce(viewer)
            if (current.role === 'viewer') send(host, { type: 'authorized', id: viewer.id, key: viewer.key, permission: access, owner: viewer.owner === host.owner })
            send(target, { type: 'signal', from: current.id, envelope: message.envelope }); return
          }
          if (message.type === 'sessions' && presence) {
            if (message.capabilities !== undefined) {
              if (!message.capabilities || typeof message.capabilities !== 'object' || Object.keys(message.capabilities).some(key => !['management','sessionCreate','pageCreate','profiles','proxy','streamQuality','verifiedAttention','fingerprints'].includes(key)) || Object.values(message.capabilities).some(value => value !== 1)) throw new Error('Invalid capabilities')
            }
            let capabilities = message.capabilities ?? current.capabilities
            let sessions = message.sessions
            if (!Array.isArray(sessions) || sessions.length > 100 || !sessions.every((session: ListedSession) =>
              typeof session.id === 'string' && session.id.length <= 128 && typeof session.name === 'string' && session.name.length <= 256 &&
              (session.canClose === undefined || typeof session.canClose === 'boolean') &&
              (session.canClosePages === undefined || typeof session.canClosePages === 'boolean') &&
              (session.lastActivityAt === undefined || Number.isFinite(session.lastActivityAt) && session.lastActivityAt >= 0) &&
              Array.isArray(session.panes) && session.panes.length <= 100 && session.panes.every(pane =>
                typeof pane.id === 'string' && pane.id.length <= 128 && typeof pane.title === 'string' && pane.title.length <= 512))) throw new Error('Invalid sessions')
            let machine = message.machine
            if (machine !== undefined && (!machine || typeof machine !== 'object' || Array.isArray(machine) || Object.keys(machine).some(key => !['name', 'platform', 'arch', 'version', 'revision'].includes(key)) || ['name', 'platform', 'arch'].some(key => typeof machine[key] !== 'string' || !machine[key].trim() || machine[key].length > 128 || /[\x00-\x1f\x7f]/.test(machine[key])) || ['version', 'revision'].some(key => machine[key] !== undefined && (typeof machine[key] !== 'string' || machine[key].length > 64 || /[\x00-\x1f\x7f]/.test(machine[key]))))) throw new Error('Invalid machine')
            if (current.kind === 'included' && (sessions.length!==1 || sessions[0].panes.length!==1 || !capabilities?.management || capabilities.sessionCreate || capabilities.pageCreate)) throw new Error('Invalid included browser capabilities')
            let registration = presence
            sessionReport = sessionReport.then(async active => {
              if (!active || connection.readyState !== WebSocket.OPEN) return false
              if (!await registration.report(sessions, capabilities ?? {})) return false
              current.capabilities = capabilities
              current.machine = machine
              current.sessions = sessions
              return true
            })
            if (!await sessionReport) return connection.close(1008, 'Host registration required')
            await publish(); return
          }
          if (message.type === 'usage' && current.role === 'host') {
            let values = ['sequence', 'started', 'succeeded', 'failed', 'active', 'browserMs'].map(key => message[key])
            let day = message.day ?? new Date().toISOString().slice(0, 10)
            if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day)) || day > new Date().toISOString().slice(0, 10) || Date.parse(day) < Date.now() - 30 * 86400000) throw new Error('Invalid usage day')
            if (!values.every(value => Number.isSafeInteger(value) && value >= 0)) throw new Error('Invalid usage')
            await pool.query('INSERT INTO bmux_usage (service,host,generation,sequence,started,succeeded,failed,active,browser_ms,day) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (service,host,generation,day) DO UPDATE SET sequence=excluded.sequence,started=excluded.started,succeeded=excluded.succeeded,failed=excluded.failed,active=excluded.active,browser_ms=excluded.browser_ms,recorded=now() WHERE bmux_usage.sequence<excluded.sequence', [current.service, current.id, current.generation, ...values, day])
          }
        })().catch(() => connection.close(1008, 'Invalid message'))
      })
      connection.on('close', () => {
        if (peers.get(current.id) !== current) return
        peers.delete(current.id)
        if (presence) void presence.disconnect().catch(() => undefined)
        else void pool.query('DELETE FROM bmux_stream_leases WHERE viewer=$1 RETURNING *', [current.id]).then(result => { for (let lease of result.rows) { let host = peers.get(lease.host); if (host && host.generation === lease.generation) send(host, { type: 'stream-revoked', connection: lease.connection }) } }).catch(() => undefined)
        void publish().catch(() => undefined)
        void notifyDisconnected(peers, current, permission, send).catch(() => undefined)
      })
    }
    sockets.handleUpgrade(request, socket, head, connection => {
      connection.on('error', () => undefined)
      if (!presence) return attach(connection)
      // Only publish a host after a completed WebSocket upgrade and authenticated registration.
      connection.pause()
      registeringHosts.add(peer.id)
      let registration = presence
      void registration.register().then(async accepted => {
        if (!accepted) {
          connection.resume()
          return connection.close(1008, 'Host registration refused')
        }
        if (stopped || connection.readyState !== WebSocket.OPEN) {
          connection.terminate()
          await registration.disconnect()
          return
        }
        attach(connection)
        connection.resume()
      }).catch(() => connection.terminate()).finally(() => registeringHosts.delete(peer.id))
    })
  })().catch(() => socket.destroy())
})
let hookTimer = setInterval(() => { if (ready) void activityHooks.deliver().catch(() => undefined) },1000)
let timer = setInterval(() => {
  if (!ready) return
  for (let [ticket, value] of tickets) if (value.expires <= Date.now()) tickets.delete(ticket)
  for (let [hash, expires] of revokedWebLogins) if (expires <= Date.now()) revokedWebLogins.delete(hash)
  for (let peer of peers.values()) { if (!peer.alive) peer.socket.terminate(); else { refreshIce(peer); peer.alive = false; peer.socket.ping() } }
  void leases.expire().then(rows => { for (let lease of rows) { let host = peers.get(lease.host); if (host?.generation === lease.generation) send(host, { type: 'stream-revoked', connection: lease.connection }) } }).catch(() => { for (let peer of peers.values()) if (peer.role === 'host') peer.socket.close(1011, 'Stream permits unavailable') })
  void pool.query("DELETE FROM bmux_usage WHERE recorded<now()-interval '30 days'; DELETE FROM bmux_logins WHERE expires<now(); DELETE FROM bmux_password_attempts WHERE expires<now()").catch(() => undefined)
  void pool.query('SELECT id FROM bmux_services WHERE revoked').then(result => { for (let row of result.rows) for (let peer of peers.values()) if (peer.service === row.id) peer.socket.close(1008, 'Revoked') }).catch(() => { for (let peer of peers.values()) peer.socket.close(1011, 'Authorization unavailable') })
  let nativePeers=[...peers.values()].filter(peer=>peer.nativeSession)
  if(nativePeers.length)void pool.query('SELECT m.session_id,m.device_id FROM bmux_mobile_devices m JOIN bmux_mobile_sessions s ON s.id=m.session_id JOIN bmux_devices d ON d.id=m.device_id WHERE NOT s.revoked AND s.expires>now() AND NOT d.revoked').then(result=>{for(let peer of nativePeers)if(!result.rows.some(row=>row.session_id===peer.nativeSession&&row.device_id===peer.id))peer.socket.close(1008,'Session revoked')}).catch(()=>{for(let peer of nativePeers)peer.socket.close(1011,'Authorization unavailable')})
}, 15000)
server.listen(Number(process.env.PORT ?? 8788), '0.0.0.0')
void initialize().catch(error => { console.error(`Database initialization failed: ${(error as { code?: string }).code ?? 'unknown'}`); process.exit(1) })
for (let signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => { stopped = true; clearInterval(timer); clearInterval(hookTimer); for (let peer of peers.values()) peer.socket.close(); server.close(() => { void pool.end() }) })
