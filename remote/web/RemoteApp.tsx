import { useContext, useEffect, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent, PointerEvent, WheelEvent, ChangeEvent, ReactNode } from 'react'
import { api, createViewer } from './client'
import type { Host, State } from './client'
import styles from './style.module.css'
import { RemoteAccount } from '../../src/renderer/RemoteAccount'
import { RemoteMachineDetails, useRemoteMachineColors } from '../../src/renderer/RemoteMachine'
import { remoteMachineName } from '../../src/shared/remote-tree'
import type { RemoteSession } from '../../src/shared/remote-sessions'
import { SessionTree } from './SessionTree'
import { SessionFingerprints } from './SessionFingerprints'
import { DemoWorkspace } from './DemoWorkspace'
import { WorkspaceHeader, WorkspaceNavigation, WorkspaceViewContext } from './WorkspaceChrome'
import { useGoogleLogin } from './useGoogleLogin'
import type { RemoteResumeAcknowledgement } from '../../src/shared/remote-attention'
import { webUrl } from '../../src/shared/web-url'
import { addressView, navigationFailure } from './navigation'
import type { SentAddress } from './navigation'
let visitBilling = (url: string) => { let target = new URL(url); if (target.protocol !== 'https:' || !['checkout.stripe.com','billing.stripe.com'].includes(target.hostname)) throw new Error('Invalid checkout URL'); location.assign(target.href) }

type Viewer = Awaited<ReturnType<typeof createViewer>>
let sessionFromUrl = () => {
  let params = new URLSearchParams(location.search), host = params.get('host'), session = params.get('session')
  return host && session ? `${host}:${session}` : ''
}
let viewFromUrl = () => {
  let view = new URLSearchParams(location.search).get('view')
  return view === 'account' || view === 'boxes' ? view : undefined
}
let setSessionUrl = (host?: string, session?: string) => {
  let url = new URL(location.href)
  if (host && session) { url.searchParams.set('host', host); url.searchParams.set('session', session) }
  else { url.searchParams.delete('host'); url.searchParams.delete('session') }
  if (url.href !== location.href) history.pushState(null, '', url)
}
type IconName = 'back' | 'forward' | 'reload' | 'keyboard' | 'close' | 'fit' | 'enter' | 'user'
let Icon = ({ name }: { name: IconName }) => {
  let paths: Record<IconName, ReactNode> = {
    back: <path d="M20 12H4m7-7-7 7 7 7" />,
    forward: <path d="M4 12h16m-7-7 7 7-7 7" />,
    reload: <path d="M20 4v6h-6m6 0a8 8 0 1 0 .2 5" />,
    keyboard: <><rect x="2" y="5" width="20" height="14" rx="3" /><path d="M6 9h1m4 0h2m4 0h1M6 13h1m4 2h7" /></>,
    close: <path d="M5 5l14 14M19 5 5 19" />,
    fit: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M9 9H7v2m8-2h2v2M7 13v2h2m8-2v2h-2" /></>,
    enter: <path d="M20 5v6a4 4 0 0 1-4 4H4m5-5-5 5 5 5" />,
    user: <><circle cx="12" cy="8" r="3.5" /><path d="M5.5 20a6.5 6.5 0 0 1 13 0" /></>,
  }
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>
}
let BrowserAction = ({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) => {
  let [dismissed, setDismissed] = useState(false)
  return <div className={styles.browserAction} data-dismissed={dismissed || undefined}
    onMouseEnter={() => setDismissed(false)}
    onFocus={() => setDismissed(false)}
    onKeyDown={event => { if (event.key === 'Escape') setDismissed(true) }}>
    <button type="button" className={styles.iconButton} aria-label={label} onClick={() => { setDismissed(true); onClick() }}><Icon name={icon} /></button>
    <span className={styles.actionTooltip} role="tooltip">{label}</span>
  </div>
}

let BrowserAddress = ({ url, navigate }: { url: string; navigate: (input: string) => boolean }) => {
  let [draft, setDraft] = useState<string>()
  let address = draft ?? url
  let submit = (event: FormEvent) => {
    event.preventDefault()
    if (address.trim() && navigate(address)) setDraft(undefined)
  }
  return <form className={styles.browserAddress} onSubmit={submit} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setDraft(undefined)
  }}>
    <input aria-label="Address" type="text" inputMode="url" enterKeyHint="go" value={address} placeholder="Enter URL" autoCapitalize="none" autoComplete="off" autoCorrect="off" spellCheck={false}
      onChange={event => setDraft(event.target.value)}
      onKeyDown={event => { if (event.key === 'Escape') setDraft(undefined) }} />
    <button type="submit" disabled={!address.trim()}>Go</button>
  </form>
}

export let RemoteApp = () => {
  let [viewer, setViewer] = useState<Viewer>(), [hosts, setHosts] = useState<Host[]>([]), [state, setState] = useState<State>()
  let [error, setError] = useState(''), [text, setText] = useState(''), [watching, setWatching] = useState(false)
  let [selectedId, setSelectedId] = useState(''), [usage, setUsage] = useState<{ service: string; started: number; succeeded: number; failed: number; browser_ms: number }[]>([])
  let [target, setTarget] = useState(sessionFromUrl)
  let [owner, setOwner] = useState(''), [services, setServices] = useState<{ id: string; revoked: boolean }[]>([])
  let [providers, setProviders] = useState<{ appleEnabled: boolean; appleLinked: boolean }>()
  let [serviceName, setServiceName] = useState(''), [createdKey, setCreatedKey] = useState(''), [keyService, setKeyService] = useState('')
  let [grantService, setGrantService] = useState(''), [grantUser, setGrantUser] = useState(''), [grantPermission, setGrantPermission] = useState<'watch' | 'control'>('watch')
  let [grants, setGrants] = useState<{ service: string; user_id: string; permission: string }[]>([])
  let [view, setView] = useState<'sessions' | 'service'>(() => viewFromUrl() ? 'service' : 'sessions')
  let [rent, setRent] = useState(() => viewFromUrl() === 'boxes')
  let workspace = useContext(WorkspaceViewContext), visible = !workspace || workspace.active === 'nodes'
  let watchable = visible && view === 'sessions'
  let [auth, setAuth] = useState<'checking' | 'signed-out' | 'connecting' | 'ready'>('checking')
  let [knownAccount, setKnownAccount] = useState(() => localStorage.getItem('bmux-known-account') === '1')
  let [pro, setPro] = useState<boolean>()
  let [hostsLoaded, setHostsLoaded] = useState(false)
  let [machineId, setMachineId] = useState<string>()
  let machine = hosts.find(host => host.id === machineId), machineColors = useRemoteMachineColors(hosts)
  let [resuming,setResuming]=useState(false)
  let listed = hosts.flatMap(host => host.sessions.flatMap(session => session.panes.length ? [{ host, session, pane: session.panes[0] }] : []))
  let selected = listed.find(item => `${item.host.id}:${item.session.id}` === selectedId)
  let mounted = useRef(true)
  let video = useRef<HTMLVideoElement>(null), inputDialog = useRef<HTMLDialogElement>(null), inputField = useRef<HTMLInputElement>(null), active = useRef<Viewer | undefined>(undefined), reconnectTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined), watchRequest = useRef(0), pausedPane = useRef<string | undefined>(undefined)
  let viewport = state && state.viewports[state.pane]
  let session = state?.sessions.find(session => session.windows.some(window => window.panes.some(pane => pane.id === state.pane)))
  let pane = session?.windows.flatMap(window => window.panes).find(pane => pane.id === state?.pane)
  let [sent, setSent] = useState<SentAddress>(), latestSent = useRef<SentAddress | undefined>(undefined)
  let navigation = state?.navigation?.[state.pane]
  let { address, loading, leaving } = addressView(pane?.url ?? '', navigation, sent?.pane === state?.pane ? sent : undefined)
  let notice = error || (navigation?.error ? navigationFailure(address, navigation.error) : '')
  let lease = session && state?.controls[session.id], controlling = !!viewer && !!lease && lease.owner === viewer.id
  let report = (error: unknown) => setError(error instanceof Error ? error.message : 'Operation failed')
  let signOut = async () => {
    try { await api('/api/logout', {}) }
    catch (error) { if (!(error instanceof Error) || error.message !== 'Sign in to continue') throw error }
    localStorage.removeItem('bmux-known-account')
    localStorage.removeItem('bmux-device-key')
    location.replace('/')
  }
  let connect = async () => {
    clearTimeout(reconnectTimer.current)
    setAuth('connecting'); setHostsLoaded(false)
    active.current?.close(); active.current = undefined; setViewer(undefined); setHosts([]); setState(undefined); setSelectedId(''); setError('')
    if (video.current) video.current.srcObject = null
    let next = await createViewer({ hosts: nextHosts => { setHosts(nextHosts); setHostsLoaded(true) }, stream: stream => { if (video.current) { video.current.srcObject = stream; void video.current.play().catch(() => undefined) } }, state: setState, error: setError, disconnected: () => { if (!mounted.current) return; if (video.current) video.current.srcObject = null; setState(undefined); setSelectedId(''); setHosts([]); setHostsLoaded(false); setViewer(undefined); setAuth('connecting'); setError('Connection lost. Trying again.'); reconnectTimer.current = setTimeout(() => { void connect().catch(report) }, 2000) } })
    if (!mounted.current) { next.close(); return }
    active.current = next; setViewer(next); setAuth('ready')
    let [account, listed, access, counts] = await Promise.all([api('/api/me'), api('/api/services'), api('/api/grants'), api('/api/usage')])
    setPro(account.pro === true); setOwner(account.owner); setServices(listed); setGrants(access); setUsage(counts)
    setProviders(await api('/api/auth/providers'))
  }
  useEffect(() => {
    let cancelled = false
    mounted.current = true
    void api('/api/me').then(account => { if (!cancelled) { setPro(account.pro === true); localStorage.setItem('bmux-known-account', '1'); setKnownAccount(true); void connect().catch(report) } }).catch(error => {
      if (cancelled) return
      if (error instanceof Error && error.message === 'Sign in to continue') { localStorage.removeItem('bmux-known-account'); setKnownAccount(false); setAuth('signed-out') }
      else report(error)
    })
    return () => { cancelled = true; mounted.current = false; clearTimeout(reconnectTimer.current); active.current?.close() }
  }, [])
  useEffect(() => {
    if (!viewer || !controlling || !session || !lease) return
    let timer = setInterval(() => viewer.send({ type: 'renew', session: session.id, generation: lease.generation }), 10000)
    return () => clearInterval(timer)
  }, [viewer, controlling, session?.id, lease?.generation])
  useEffect(() => {
    if (!viewer) return
    let timer = setInterval(() => { void api('/api/usage').then(setUsage).catch(() => undefined) }, 15000)
    return () => clearInterval(timer)
  }, [viewer])
  useEffect(() => { latestSent.current = undefined; setSent(undefined) }, [state?.pane])
  useEffect(() => { setSent(current => current?.failed ? undefined : current) }, [pane?.url, navigation?.url])
  let watch = (host: Host, session: Host['sessions'][number], updateUrl = true, preferredPane?: string) => {
    let pane = preferredPane ?? (selectedId === `${host.id}:${session.id}` && state ? state.pane : session.panes[0]?.id)
    if (!viewer || !pane) return
    if (selectedId === `${host.id}:${session.id}` && state) { if (pane !== state.pane) viewer.send({ type: 'switch', pane }); return }
    let request = ++watchRequest.current
    if (updateUrl) { setSessionUrl(host.id, session.id); setTarget(`${host.id}:${session.id}`) }
    setSelectedId(`${host.id}:${session.id}`); setWatching(true); setState(undefined); setError('')
    if (video.current) video.current.srcObject = null
    void viewer.watch(host, session.id, pane).catch(error => { if (request === watchRequest.current) report(error) }).finally(() => { if (request === watchRequest.current) setWatching(false) })
  }
  let leave = (updateUrl = true) => { ++watchRequest.current; viewer?.stop(); if (updateUrl) { pausedPane.current = undefined; setSessionUrl(); setTarget('') } setSelectedId(''); setWatching(false); setState(undefined); setError(''); if (video.current) video.current.srcObject = null }
  useEffect(() => {
    if (!workspace || !visible) return
    let requested = viewFromUrl()
    setRent(requested === 'boxes'); setView(requested ? 'service' : 'sessions')
  }, [visible])
  // A hidden session gives up its stream and control, then reopens on return.
  useEffect(() => {
    if (watchable || !selectedId) return
    pausedPane.current = state?.pane
    leave(false)
  }, [watchable, selectedId])
  useEffect(() => {
    if (!watchable || !pro || !viewer || !hostsLoaded || !target || selectedId === target) return
    let match = listed.find(item => `${item.host.id}:${item.session.id}` === target)
    if (!match) return
    let pane = match.session.panes.find(pane => pane.id === pausedPane.current)?.id
    pausedPane.current = undefined
    watch(match.host, match.session, false, pane)
  }, [watchable, pro, viewer, hosts, hostsLoaded, target, selectedId])
  useEffect(() => {
    let restore = () => {
      if (location.pathname.replace(/\/$/, '') === '/accounts') return
      let next = sessionFromUrl()
      setView('sessions')
      if (next === target) return
      leave(false); pausedPane.current = undefined; setTarget(next)
    }
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [viewer, target])
  let createService = (event: FormEvent) => { event.preventDefault(); void api('/api/services', { service: serviceName.trim() }).then(async (result) => { setCreatedKey(result.key); setKeyService(result.service); setServiceName(''); setServices(await api('/api/services')); setError('') }).catch(report) }
  let rotateService = (service: string) => { void api('/api/services/rotate', { service }).then(result => { setCreatedKey(result.key); setKeyService(result.service); setError('') }).catch(report) }
  let revokeService = (service: string) => { if (!window.confirm(`Revoke ${service} and disconnect its hosts?`)) return; void api('/api/services/revoke', { service }).then(async () => { setServices(await api('/api/services')); setError('') }).catch(report) }
  let saveGrant = (event: FormEvent) => { event.preventDefault(); void api('/api/grants', { service: grantService, user: grantUser.trim(), permission: grantPermission }).then(async () => { setGrants(await api('/api/grants')); setGrantUser(''); setError('') }).catch(report) }
  let removeGrant = (service: string, user: string) => { void api('/api/grants', { service, user, permission: null }).then(async () => setGrants(await api('/api/grants'))).catch(report) }
  let resize = () => { if (controlling && video.current) viewer?.send({ type: 'resize', generation: lease?.generation, width: Math.max(320, Math.min(1920, Math.round(video.current.clientWidth))), height: Math.max(200, Math.min(1080, Math.round(video.current.clientHeight))) }) }
  let acquire = () => { if (session) viewer?.send({ type: 'acquire', session: session.id, takeover: !!lease }) }
  let release = () => { if (session) viewer?.send({ type: 'release', session: session.id }) }
  let help = state?.attention?.find(item => item.pane === state.pane)
  let resume = () => {
    if (!controlling || !help || !viewer || !session || resuming || help.status==='verifying') return
    setResuming(true)
    void viewer.request<RemoteResumeAcknowledgement>({type:'resume',generation:lease?.generation,episode:help.episode,...(help.revision ? {revision:help.revision} : {})}).then(result=>{
      if(result.resumed!==true)throw new Error('Resume was not acknowledged')
      viewer.send({type:'release',session:session.id})
    }).catch(report).finally(()=>setResuming(false))
  }
  let command = (method: string, args: Record<string, unknown> = {}) => { if (controlling && state) viewer?.send({ type: 'command', generation: lease?.generation, command: { method, args: { tab: state.pane, ...args } } }) }
  let send = (next?: SentAddress) => { latestSent.current = next; setSent(next) }
  let navigate = (input: string) => {
    if (!controlling || !viewer || !state) return false
    let url: string
    try { url = webUrl(input) } catch (error) { report(error); return false }
    let next: SentAddress = { pane: state.pane, url }
    setError(''); send(next)
    // Older hosts reply once the page has loaded, so allow for a slow page.
    void viewer.request({ type: 'command', generation: lease?.generation, command: { method: 'navigate', args: { tab: state.pane, url } } }, 60000).then(() => {
      if (latestSent.current === next) send()
    }).catch(error => {
      if (latestSent.current !== next) return
      send({ ...next, failed: true }); setError(navigationFailure(url, error instanceof Error ? error.message : 'Remote operation failed'))
    })
    return true
  }
  let navigateHistory = (method: string) => { setError(''); send(); command(method) }
  let back = () => navigateHistory('back'), forward = () => navigateHistory('forward'), reload = () => navigateHistory('reload')
  let choosePane = (event: ChangeEvent<HTMLSelectElement>) => viewer?.send({ type: 'switch', pane: event.target.value })
  let pointer = (event: PointerEvent<HTMLVideoElement> | WheelEvent<HTMLVideoElement>, type: string) => {
    if (!controlling || !video.current) return
    event.preventDefault()
    let target = video.current, rect = target.getBoundingClientRect(), scale = Math.min(rect.width / target.videoWidth, rect.height / target.videoHeight)
    let x = Math.round((event.clientX - rect.left - (rect.width - target.videoWidth * scale) / 2) / scale), y = Math.round((event.clientY - rect.top - (rect.height - target.videoHeight * scale) / 2) / scale)
    if (x < 0 || y < 0 || x > target.videoWidth || y > target.videoHeight || !viewport) return
    x = Math.round(x * viewport.width / target.videoWidth); y = Math.round(y * viewport.height / target.videoHeight)
    viewer?.send({ type: 'input', generation: lease?.generation, viewportGeneration: viewport?.generation, event: { type, x, y, button: event.button === 2 ? 'right' : 'left', clickCount: 1, ...(type === 'mouseWheel' ? { deltaX: (event as WheelEvent).deltaX, deltaY: (event as WheelEvent).deltaY } : {}) } })
  }
  let down = (event: PointerEvent<HTMLVideoElement>) => { event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId); pointer(event, 'mouseDown') }
  let up = (event: PointerEvent<HTMLVideoElement>) => pointer(event, 'mouseUp')
  let move = (event: PointerEvent<HTMLVideoElement>) => pointer(event, 'mouseMove')
  let scroll = (event: WheelEvent<HTMLVideoElement>) => pointer(event, 'mouseWheel')
  let keyboard = (event: KeyboardEvent<HTMLVideoElement>) => {
    if (!controlling || event.nativeEvent.isComposing) return
    event.preventDefault()
    let keyCode = ({ ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down' } as Record<string, string>)[event.key] ?? event.key
    let modifiers = [event.shiftKey && 'shift', event.ctrlKey && 'control', event.altKey && 'alt', event.metaKey && 'meta'].filter(Boolean)
    viewer?.send({ type: 'input', generation: lease?.generation, viewportGeneration: viewport?.generation, event: { type: event.type === 'keyup' ? 'keyUp' : event.key.length === 1 && !event.ctrlKey && !event.metaKey ? 'char' : 'keyDown', keyCode, modifiers } })
  }
  let changeText = (event: ChangeEvent<HTMLInputElement>) => setText(event.target.value)
  let enter = () => command('key', { key: 'Enter' })
  let sendText = (event: FormEvent) => { event.preventDefault(); if (controlling && text) { viewer?.send({ type: 'text', generation: lease?.generation, text }); setText('') } inputDialog.current?.close() }
  let openInput = () => { inputDialog.current?.showModal(); inputField.current?.focus() }
  let showSessions = () => {
    if (view === 'service') { setView('sessions'); return }
    inputDialog.current?.close(); leave(); setMachineId(undefined)
  }
  // Phones hide the list while a session is open, so expanding Nodes goes back to it.
  let expandNodes = () => { if ((selected || machine) && window.matchMedia('(max-width: 767px)').matches) showSessions() }
  let selectTree = (host: Host, session: RemoteSession, pane?: string) => { setMachineId(undefined); setView('sessions'); watch(host, session, true, pane) }
  let showMachine = (host: Host) => { setView('sessions'); setMachineId(host.id) }
  let closeMachine = () => { setMachineId(undefined); requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-machine-details="${CSS.escape(machineId ?? '')}"]`)?.focus({ preventScroll: true })) }
  let connectRelay = () => { setRent(false); setView('service') }
  let addBox = () => { setRent(true); setView('service') }
  let { ready: googleReady, signIn } = useGoogleLogin(async () => { localStorage.setItem('bmux-known-account', '1'); setKnownAccount(true); setAuth('connecting'); await connect().catch(report) }, error => { if (auth === 'signed-out') report(error) })
  let buyRelay = () => { connectRelay(); if (!viewer) signIn() }
  let connecting = <section className={styles.signIn}><p role="status" className={styles.loadingMessage}>{auth === 'checking' ? 'Signing in…' : 'Connecting…'}</p></section>
  let service = !viewer ? connecting : <section className={styles.serviceView}><div className={styles.sectionHeading}><button onClick={showSessions}><Icon name="back" />Sessions</button></div><h2>{rent ? 'Add box' : 'Account'}</h2><RemoteAccount api={api} visit={visitBilling} signIn={signIn} signOut={signOut} rent={rent} view={rent ? 'boxes' : 'account'} />{!rent && <><p>Account ID: <code>{owner}</code></p>{providers?.appleEnabled && <p>{providers.appleLinked ? 'Apple linked' : <a href="/api/auth/providers/apple/link">Link Apple</a>}</p>}<details><summary>Services and access</summary>
      <form className={styles.row} onSubmit={createService}><input aria-label="New service name" placeholder="Service name" value={serviceName} onChange={event => setServiceName(event.target.value)} required /><button>Create API key</button></form>
      {createdKey && <p>Save the key for {keyService} now. It is shown once: <code>{createdKey}</code><button onClick={() => setCreatedKey('')}>Dismiss</button></p>}
      {services.filter(service => !service.revoked).map(service => <p key={service.id}>{service.id} <button onClick={() => rotateService(service.id)}>Rotate key</button> <button onClick={() => revokeService(service.id)}>Revoke</button></p>)}
      {services.filter(service => !service.revoked).length > 0 && <form className={styles.row} onSubmit={saveGrant}>
        <select aria-label="Grant service" value={grantService} onChange={event => setGrantService(event.target.value)} required><option value="">Service</option>{services.filter(service => !service.revoked).map(service => <option key={service.id}>{service.id}</option>)}</select>
        <input aria-label="User account ID" placeholder="User account ID" value={grantUser} onChange={event => setGrantUser(event.target.value)} required />
        <select aria-label="Permission" value={grantPermission} onChange={event => setGrantPermission(event.target.value as 'watch' | 'control')}><option value="watch">Watch</option><option value="control">Control</option></select><button>Grant</button>
      </form>}
      {grants.map(grant => <p key={`${grant.service}:${grant.user_id}`}>{grant.service} · <code>{grant.user_id}</code> · {grant.permission} <button onClick={() => removeGrant(grant.service, grant.user_id)}>Remove</button></p>)}
    </details>
    <div className={styles.usage}><h3>Usage <span>LAST 30 DAYS</span></h3>{usage.length ? <div className={styles.tableScroll}><table><thead><tr><th>Service</th><th>Started</th><th>Succeeded</th><th>Failed</th><th>Active minutes</th></tr></thead><tbody>{usage.map(item => <tr key={item.service}><td>{item.service}</td><td>{item.started}</td><td>{item.succeeded}</td><td>{item.failed}</td><td>{Math.round(item.browser_ms / 60000)}</td></tr>)}</tbody></table></div> : <p>No usage in the last 30 days.</p>}</div></>}</section>
  return <main className={styles.main} hidden={!visible}>
    <WorkspaceHeader demo={auth === 'signed-out' || pro === false} checking={auth === 'checking' || auth === 'connecting'} home={showSessions} signIn={auth === 'signed-out' ? signIn : undefined} ready={googleReady} account={(viewer || knownAccount) ? <button className={styles.avatar} onClick={() => { if (!viewer) return; setRent(false); setView(view === 'service' && !rent ? 'sessions' : 'service') }} aria-label="Account" title="Account" disabled={!viewer} aria-busy={auth !== 'ready'}><Icon name="user" />{auth !== 'ready' && <span className={styles.avatarSpinner} />}</button> : undefined} />
    {notice && <p role="status" className={styles.error}>{notice}</p>}

    {(auth === 'signed-out' || pro === false) && <DemoWorkspace buy={buyRelay} panel={auth !== 'signed-out' && view === 'service' ? service : undefined} open={() => setView('sessions')} />}
    {auth !== 'signed-out' && pro !== false && <div className={`${styles.workspace} ${view === 'sessions' && (selected || machine) ? styles.workspaceActive : ''}`}><aside className={styles.library} aria-label="Sessions"><WorkspaceNavigation active="nodes" onActive={expandNodes} nodes={pro && <><div className={styles.sectionHeading}><h1>Sessions</h1><span>{hostsLoaded ? listed.length : '…'}</span></div><div className={styles.libraryActions}><button onClick={connectRelay}>Relay</button><button onClick={addBox}>Add box</button></div>{hostsLoaded && listed.length === 0 && <p>No sessions available</p>}
      <div className={styles.sessions}><SessionTree hosts={hosts} selected={selectedId || target} pane={state?.pane} select={selectTree} details={showMachine} color={machineColors.color} /></div></>} />
    </aside>
    {view === 'service' ? service : !viewer || pro === undefined ? connecting : <>
    {machine && <section className={styles.machineDetails} aria-label="Remote machine details"><RemoteMachineDetails host={machine} name={remoteMachineName(machine, hosts)} color={machineColors.color(machine.id)} changeColor={color => machineColors.save(machine.id, color)} back={{ label: 'Back to preview', run: closeMachine }} /></section>}
    {selected ? <section className={styles.viewer} aria-label="Session viewer" hidden={!!machine}>
      <div className={styles.viewerToolbar}><button className={`${styles.iconButton} ${styles.mobileBack}`} onClick={showSessions} aria-label="Sessions" title="Sessions"><Icon name="back" /></button>
        {state && <select className={styles.paneSelect} aria-label="Pane" value={state.pane} onChange={choosePane}>{state.sessions.flatMap(session => session.windows.flatMap(window => window.panes.map(pane => <option key={pane.id} value={pane.id}>{session.name} · {pane.title || pane.url || 'Blank page'}</option>)))}</select>}
        <span className={styles.status}>{watching ? 'Connecting' : controlling ? 'Controlling' : 'Watching'}</span>
        {selected.host.permission === 'control' && state && (controlling ? <button className={styles.controlButton} onClick={release}>Release control</button> : <button className={styles.controlButton} onClick={acquire}>{lease ? 'Take over' : 'Take control'}</button>)}
      </div>
      {controlling && <div className={styles.controls} role="group" aria-label="Browser controls">
        <div className={styles.controlGroup}>
          <BrowserAction icon="back" label="Back" onClick={back} />
          <BrowserAction icon="forward" label="Forward" onClick={forward} />
          <BrowserAction icon="reload" label="Reload" onClick={reload} />
        </div>
        <BrowserAddress key={state?.pane} url={address} navigate={navigate} />
        <div className={styles.controlGroup}>
          <BrowserAction icon="keyboard" label="Type into page" onClick={openInput} />
          <BrowserAction icon="enter" label="Press Enter" onClick={enter} />
          <BrowserAction icon="fit" label="Fit viewport" onClick={resize} />
        </div>
      </div>}
      {viewer && state && session && selected.host.owner && selected.host.capabilities?.fingerprints && <SessionFingerprints key={`${selected.host.id}:${state.pane}`} viewer={viewer} session={session.id} pane={state.pane} lease={controlling ? lease?.generation : undefined} />}
      {help && <div className={styles.attention}><span>{help.status==='verifying' ? 'Verifying' : help.reason === 'help' ? 'Agent needs your help. Resolve the issue, then resume.' : 'Automation paused for verification. Resolve the issue, then resume.'}</span>{controlling && help.status!=='verifying' && <button onClick={resume} disabled={resuming}>Resume automation</button>}</div>}
      {loading && <div className={styles.progress} role="progressbar" aria-label="Loading page" />}
      <video ref={video} className={styles.video} data-leaving={leaving || undefined} muted autoPlay playsInline tabIndex={0} data-viewport-width={viewport?.width} data-viewport-height={viewport?.height} onPointerDown={down} onPointerUp={up} onPointerMove={move} onWheel={scroll} onKeyDown={keyboard} onKeyUp={keyboard} aria-label="Remote browser" />
    </section> : !machine && <section className={styles.emptyViewer} aria-label="Session preview"><p>Select a session.</p></section>}</>}</div>}
    <dialog ref={inputDialog} className={styles.dialog} aria-label="Type into page">
      <form onSubmit={sendText}>
        <div className={styles.dialogHeading}>
          <strong>Type into page</strong>
          <button type="button" className={styles.iconButton} onClick={() => inputDialog.current?.close()} aria-label="Close" title="Close"><Icon name="close" /></button>
        </div>
        <input ref={inputField} aria-label="Text" value={text} onChange={changeText} placeholder="Enter text" required />
        <button className={styles.primaryButton}>Type</button>
      </form>
    </dialog>
  </main>
}
