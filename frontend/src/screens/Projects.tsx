import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { API, notifyAccountChanged, session } from '../api'
import { useAccounts } from '../accounts'
import { useAsync, useIsDesktop } from '../hooks'
import { Ic } from '../icons'
import { TopBar } from '../components/topbar'
import { Overlay } from '../components/sheets'
import { Flag, Spinner } from '../components/ui'
import { InvoiceDay } from '../components/invoiceday'
import { InvoiceLine } from '../components/invoiceline'
import { useToast } from '../components/toast'
import { tb } from '../format'
import { NO_PROXY, proxyProblem, proxyUrl, readProxy, type ProxyFields } from '../proxy'
import type { AccountInfo, AccountProbe, AccountUpdateRequest } from '../types'

export default function Projects() {
  const navigate = useNavigate()
  const desktop = useIsDesktop()
  const toast = useToast()
  const { accounts, activeId, loading, loaded, select, reload, me } = useAccounts()

  const location = useLocation()
  // Right after setup, go straight to adding the first project (an upgraded
  // panel may already have one imported from .env).
  const fromSetup = !!(location.state as { newProject?: boolean } | null)?.newProject
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<AccountInfo | null>(null)
  const [deleting, setDeleting] = useState<AccountInfo | null>(null)
  const [probes, setProbes] = useState<Record<string, AccountProbe | 'loading'>>({})

  useEffect(() => {
    if (!fromSetup || !loaded) return
    if (accounts.length === 0) setFormOpen(true)
    navigate('.', { replace: true }) // a page refresh must not reopen the form
  }, [fromSetup, loaded, accounts.length, navigate])

  const signOut = () => {
    session.clear()
    navigate('/signin', { replace: true })
  }

  const openProject = (acc: AccountInfo) => {
    select(acc.id)
    navigate('/')
  }

  const openAdd = () => {
    setEditing(null)
    setFormOpen(true)
  }

  const openEdit = (acc: AccountInfo) => {
    setEditing(acc)
    setFormOpen(true)
  }

  const runTest = async (acc: AccountInfo) => {
    setProbes((p) => ({ ...p, [acc.id]: 'loading' }))
    try {
      const res = await API.accountTest(acc.id)
      setProbes((p) => ({ ...p, [acc.id]: res }))
      toast.push({
        kind: res.ok ? 'success' : 'error',
        title: res.ok ? `${acc.name} · Connected (${res.latencyMs} ms)` : `${acc.name} · Check failed`,
        detail: res.ok ? (res.exitIp ? `Exit IP: ${res.exitIp}` : '') : res.error,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Test failed'
      setProbes((p) => ({
        ...p,
        [acc.id]: { ok: false, status: 0, latencyMs: 0, proxy: '', exitIp: '', error: message },
      }))
      toast.push({ kind: 'error', title: `${acc.name} · Test failed`, detail: message })
    }
  }

  const confirmDelete = async () => {
    if (!deleting) return
    const target = deleting
    try {
      await API.accountDelete(target.id)
      setDeleting(null)
      await reload()
      notifyAccountChanged()
      toast.push({ kind: 'success', title: `Removed ${target.name}` })
    } catch (err) {
      toast.push({
        kind: 'error',
        title: 'Failed to remove project',
        detail: err instanceof Error ? err.message : 'error',
      })
    }
  }

  const px = desktop ? 40 : 16

  return (
    <div className={desktop ? 'page page--d' : 'page'}>
      <TopBar onRefresh={() => void reload()} onSignOut={signOut} />

      <section
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: desktop ? '26px 40px 0' : '14px 16px 0',
          gap: 16,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ flex: '1 1 300px', minWidth: 0 }}>
          <h1 className="d" style={{ margin: 0 }}>
            Projects
          </h1>
          {me?.owner && <p className="t3" style={{ fontSize: 13, margin: '6px 0 0', lineHeight: 1.6 }}>
            Create a token in the Hetzner console under Security → API tokens, with read and write access. Tokens stay on
            this server and are never sent back in full to the browser.
          </p>}
        </div>

        {me?.owner && <button
          type="button"
          className="btn btn-pri"
          style={{ height: 44, padding: desktop ? '0 22px' : '0 16px' }}
          onClick={openAdd}
        >
          <Ic.Plus />
          New project
        </button>}
      </section>

      <section style={{ padding: `24px ${px}px 48px` }}>
        {loading && accounts.length === 0 ? (
          <div className="card" style={{ padding: 24, display: 'flex', alignItems: 'center', gap: 12 }}>
            <Spinner />
            <span className="m t3" style={{ fontSize: 12 }}>Loading projects…</span>
          </div>
        ) : accounts.length === 0 ? (
          <div className="card" style={{ padding: desktop ? 32 : 20, maxWidth: 560 }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <span className="sq sq-warn" />
              <span className="m" style={{ fontSize: 12, letterSpacing: '.14em', color: 'var(--warn)' }}>
                No projects yet
              </span>
            </div>
            <p style={{ fontSize: 20, fontWeight: 600, margin: '14px 0 0', lineHeight: 1.25 }}>
              Create your first project with a Hetzner Cloud API token.
            </p>
            <p className="t2" style={{ fontSize: 13.5, lineHeight: 1.55, margin: '8px 0 0' }}>
              Tokens are managed right here in the panel — no need to put <span className="m">HCLOUD_TOKEN</span> in{' '}
              <span className="m">.env</span>. Each token belongs to one Hetzner project; add as many as you need.
            </p>
            {me?.owner && <button
              type="button"
              className="btn btn-pri"
              style={{ marginTop: 20, height: 48, padding: '0 20px' }}
              onClick={openAdd}
            >
              <Ic.Plus />
              New project
            </button>}
          </div>
        ) : (
          <div className="projects">
            <div className="unit units-head" aria-hidden="true">
              <i /><span>Server</span><span>Type</span><span>CPU</span><span>Traffic this month</span><span>Per month</span>
            </div>
            {accounts.map((acc) => (
              <ProjectRow
                key={acc.id}
                acc={acc}
                probe={probes[acc.id]}
                owner={!!me?.owner}
                onOpen={() => openProject(acc)}
                onServer={(id) => { select(acc.id); navigate(`/servers/${id}`) }}
                onTest={() => void runTest(acc)}
                onEdit={() => openEdit(acc)}
                onDelete={() => setDeleting(acc)}
              />
            ))}
          </div>
        )}
      </section>

      <AccountFormOverlay
        open={formOpen}
        editing={editing}
        onClose={() => setFormOpen(false)}
        onSaved={async (saved, isNew) => {
          setFormOpen(false)
          const list = await reload()
          if (isNew && (list.length === 1 || !activeId)) {
            select(saved.id)
          } else if (saved.id === activeId) {
            notifyAccountChanged()
          }
          toast.push({
            kind: 'success',
            title: isNew ? `Added ${saved.name}` : `Updated ${saved.name}`,
          })
        }}
      />

      <Overlay open={!!deleting} onClose={() => setDeleting(null)} kind="dialog" label="Remove project" width={460}>
        <div style={{ padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="eb" style={{ color: 'var(--accent-soft)' }}>Remove project</span>
            <button type="button" className="btn btn-ico btn-bare" aria-label="Close" onClick={() => setDeleting(null)}>
              <Ic.X />
            </button>
          </div>
          <p style={{ fontSize: 18, fontWeight: 600, margin: '14px 0 0', lineHeight: 1.3 }}>
            Remove “{deleting?.name}” from ControlH?
          </p>
          <p className="t2" style={{ fontSize: 13.5, lineHeight: 1.5, margin: '8px 0 0' }}>
            This only removes the saved API token from this panel. Your servers and Floating IPs in Hetzner are not affected.
          </p>
          <div style={{ display: 'flex', gap: 10, marginTop: 22, justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => setDeleting(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn-del" onClick={() => void confirmDelete()}>
              Remove
            </button>
          </div>
        </div>
      </Overlay>
    </div>
  )
}

function AccountFormOverlay({
  open,
  editing,
  onClose,
  onSaved,
}: {
  open: boolean
  editing: AccountInfo | null
  onClose: () => void
  onSaved: (acc: AccountInfo, isNew: boolean) => Promise<void>
}) {
  const [name, setName] = useState('')
  const [token, setToken] = useState('')
  const [proxy, setProxy] = useState(NO_PROXY)
  const [note, setNote] = useState('')
  const [invoiceDay, setInvoiceDay] = useState(0)
  const [tested, setTested] = useState<AccountProbe | 'loading' | null>(null)
  const [showToken, setShowToken] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // Reset form fields whenever the modal opens for a different target.
  const [lastKey, setLastKey] = useState('')
  const key = open ? (editing ? `edit:${editing.id}` : 'new') : ''
  if (key !== lastKey) {
    setLastKey(key)
    setName(editing?.name ?? '')
    setToken('')
    setProxy(savedProxy(editing))
    setNote(editing?.note ?? '')
    setInvoiceDay(editing?.invoiceDay ?? 0)
    setTested(null)
    setShowToken(false)
    setError('')
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    const trimmedName = name.trim()
    const trimmedToken = token.trim()
    const newProxy = proxyUrl(proxy)

    if (!trimmedName) {
      setError('Project name is required.')
      return
    }
    if (!editing && !trimmedToken) {
      setError('Hetzner Cloud API token is required.')
      return
    }

    const problem = proxyProblem(proxy)
    if (problem) {
      setError(problem)
      return
    }

    setBusy(true)
    setError('')
    try {
      if (editing) {
        const req: AccountUpdateRequest = { name: trimmedName, note, invoiceDay }
        if (trimmedToken) req.token = trimmedToken
        if (newProxy !== proxyUrl(savedProxy(editing))) req.proxy = newProxy
        const saved = await API.accountUpdate(editing.id, req)
        await onSaved(saved, false)
      } else {
        const saved = await API.accountAdd({
          name: trimmedName,
          token: trimmedToken,
          proxy: newProxy || undefined,
          note,
          invoiceDay,
        })
        await onSaved(saved, true)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not verify token with Hetzner.')
    } finally {
      setBusy(false)
    }
  }

  const editProxy = (change: Partial<ProxyFields>) => {
    setProxy((p) => ({ ...p, ...change }))
    setTested(null)
  }

  const test = async () => {
    const problem = proxyProblem(proxy)
    setError(problem)
    if (problem) return
    setTested('loading')
    try {
      setTested(await API.accountTry({ id: editing?.id ?? '', token: token.trim(), proxy: proxyUrl(proxy) }))
    } catch (err) {
      setTested(null)
      setError(err instanceof Error ? err.message : 'Test failed')
    }
  }
  // without a token Hetzner answers 401, which still proves the way there works
  const noToken = !editing && !token.trim()
  const reached = tested && tested !== 'loading' && (tested.ok || (noToken && tested.status === 401))

  return (
    <Overlay open={open} onClose={onClose} kind="dialog" label={editing ? 'Edit project' : 'New project'} width={520}>
      <form onSubmit={(e) => void submit(e)} style={{ padding: 22 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 className="form-title">{editing ? 'Edit project' : 'New project'}</h2>
          <button type="button" className="btn btn-ico btn-bare" aria-label="Close" onClick={onClose}>
            <Ic.X />
          </button>
        </div>

        <div style={{ marginTop: 18 }}>
          <label className="lbl" htmlFor="acc-name">Project name</label>
          <div className="field">
            <input
              id="acc-name"
              value={name}
              placeholder="e.g. Production, Personal, Client A"
              autoFocus
              onChange={(e) => setName(e.target.value)}
            />
          </div>
        </div>

        <div style={{ marginTop: 16 }}>
          <label className="lbl" htmlFor="acc-token">
            Hetzner API token {editing ? '(leave empty to keep current)' : '(read + write)'}
          </label>
          <div className="field">
            <input
              id="acc-token"
              type={showToken ? 'text' : 'password'}
              value={token}
              placeholder={editing ? editing.tokenHint : 'Paste 64-char Hetzner Cloud API token'}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => setToken(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-ico btn-bare"
              style={{ width: 32, height: 32 }}
              aria-label={showToken ? 'Hide token' : 'Show token'}
              onClick={() => setShowToken((v) => !v)}
            >
              <Ic.Eye />
            </button>
          </div>
        </div>

        <fieldset className="form-group">
          <legend>Connection to Hetzner</legend>
          <div className="segs">
            {([['', 'Default'], ['socks5', 'SOCKS5'], ['http', 'HTTP'], ['https', 'HTTPS']] as const).map(([type, label]) => (
              <label key={type}>
                <input type="radio" className="sr" name="acc-proxy" checked={proxy.type === type} onChange={() => editProxy({ type })} />
                {label}
              </label>
            ))}
          </div>
          {!proxy.type && <p className="t3" style={{ fontSize: 12.5, margin: '10px 0 0', lineHeight: 1.5 }}>Directly, or through PROXY_URL if the server's settings file has one.</p>}

        {proxy.type && (
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '14px 12px', marginTop: 14 }}>
            <ProxyInput id="host" label="Host" value={proxy.host} placeholder="proxy.example.com" onChange={(host) => {
              const all = host.length > proxy.host.length + 1 ? readProxy(host) : null // pasted, not typed
              editProxy(all ? { ...all, type: all.type || proxy.type } : { host })
            }} />
            <ProxyInput id="port" label="Port" value={proxy.port} placeholder={{ socks5: '1080', http: '8080', https: '443' }[proxy.type]} numeric onChange={(port) => editProxy({ port })} />
            <ProxyInput id="user" label="Username (optional)" value={proxy.user} onChange={(user) => editProxy(user ? { user } : { user, password: '' })} />
            <ProxyInput id="password" label="Password (optional)" secret value={proxy.password === HIDDEN ? '' : proxy.password} placeholder={proxy.password === HIDDEN ? 'Saved' : ''} onChange={(password) => editProxy({ password })} />
            <p className="t3" style={{ gridColumn: '1 / -1', fontSize: 12, margin: 0, lineHeight: 1.5 }}>
              You can paste a whole address into Host, such as socks5://user:pass@host:port.
            </p>
          </div>
        )}

        <div className={tested && tested !== 'loading' ? (reached ? 'try try-ok' : 'try try-bad') : 'try'}>
          <button type="button" className="btn btn-sm" style={{ flex: 'none' }} disabled={tested === 'loading' || busy} onClick={() => void test()}>
            {tested === 'loading' ? <Spinner /> : <Ic.Refresh />}
            Test connection
          </button>
          <span role="status">
            {!tested && <span className="t3">See if Hetzner answers before you save.</span>}
            {tested && tested !== 'loading' && (reached
              ? `Hetzner answers in ${tested.latencyMs} ms${tested.exitIp ? `, from ${tested.exitIp}` : ''}.${noToken ? ' Add the token to check it too.' : ''}`
              : tested.error || `HTTP ${tested.status}`)}
          </span>
        </div>
        </fieldset>

        <fieldset className="form-group">
          <legend>Reminder and note <span className="t3">Optional</span></legend>
          <label className="lbl" htmlFor="acc-invoice">Next Hetzner invoice</label>
          <InvoiceDay key={key} id="acc-invoice" value={invoiceDay} onChange={setInvoiceDay} />

        <div style={{ marginTop: 16 }}>
          <label className="lbl" htmlFor="acc-note">Note</label>
          <textarea id="acc-note" className="area" dir="auto" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
          <p className="t3" style={{ fontSize: 12, margin: '6px 0 0', lineHeight: 1.5 }}>Every admin who can open this project sees it. Don't put passwords here.</p>
        </div>
        </fieldset>

        {error && (
          <div
            className="m"
            style={{
              marginTop: 16,
              padding: '10px 12px',
              border: '1px solid var(--accent-line)',
              background: 'var(--accent-dim)',
              color: 'var(--accent-soft)',
              fontSize: 12,
              lineHeight: 1.5,
            }}
          >
            {error}
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, marginTop: 22, justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-pri" disabled={busy}>
            {busy && <Spinner />}
            {editing ? 'Save changes' : 'Create project'}
          </button>
        </div>
      </form>
    </Overlay>
  )
}

/** What the server shows in place of a saved proxy password. */
const HIDDEN = '***'

const savedProxy = (acc: AccountInfo | null): ProxyFields => {
  const p = acc?.hasProxy ? readProxy(acc.proxy) : null
  return p ? { ...p, type: p.type || 'socks5' } : NO_PROXY
}

function ProxyInput({ id, label, value, placeholder, secret, numeric, onChange }: {
  id: string
  label: string
  value: string
  placeholder?: string
  secret?: boolean
  numeric?: boolean
  onChange: (v: string) => void
}) {
  return (
    <div>
      <label className="lbl" htmlFor={`proxy-${id}`}>{label}</label>
      <div className="field">
        <input
          id={`proxy-${id}`}
          type={secret ? 'password' : 'text'}
          inputMode={numeric ? 'numeric' : undefined}
          autoComplete={secret ? 'new-password' : 'off'}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
    </div>
  )
}

const SHOWN = 8

/** A project beside its servers: one row each, in columns that line up across projects. */
function ProjectRow({ acc, probe, owner, onOpen, onServer, onTest, onEdit, onDelete }: {
  acc: AccountInfo
  probe?: AccountProbe | 'loading'
  owner: boolean
  onOpen: () => void
  onServer: (id: number) => void
  onTest: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const live = useAsync(() => API.fleetOf(acc.id), [acc.id], { pollMs: 60000, cache: { key: `lights:${acc.id}`, ttlMs: 15000 } })
  const known = useAsync(() => API.fleetLast(acc.id), [acc.id], { skip: !!live.data })
  const fleet = live.data ?? known.data
  const servers = fleet?.servers ?? []
  const off = servers.filter((s) => s.status === 'off').length
  const shown = servers.length > SHOWN + 1 ? servers.slice(0, SHOWN) : servers
  const money = (v: number) => new Intl.NumberFormat('en', { style: 'currency', currency: fleet?.currency || 'EUR' }).format(v)

  return (
    <article className="card project">
      <div className="project-side">
        <header>
          <h2><button type="button" onClick={onOpen}>{acc.name}<Ic.ChevronRight /></button></h2>
          <p>{!fleet ? (live.error ? 'Servers unknown' : 'Loading servers') : !servers.length ? 'No servers yet' : off ? `${servers.length} servers, ${off} off` : servers.length === 1 ? '1 server, running' : `${servers.length} servers, all running`}</p>
        </header>
        {fleet && fleet.summary.monthly > 0 && <p className="project-cost"><b>{money(fleet.summary.monthly)}</b> per month</p>}
        <InvoiceLine acc={acc} />
        {acc.note && <p className="project-note" dir="auto" title={acc.note}>{acc.note}</p>}
        {probe && probe !== 'loading' ? (
          <p className={probe.ok ? 'project-route green' : 'project-route red'} role="status">
            {probe.ok ? `Connected in ${probe.latencyMs} ms${probe.exitIp ? ` from ${probe.exitIp}` : ''}` : probe.error || `Hetzner answered ${probe.status}`}
          </p>
        ) : acc.hasProxy && <p className="project-route" title={acc.proxy}>Proxy {readProxy(acc.proxy)?.host ?? acc.proxy}</p>}
        {owner && (
          <div className="project-acts">
            <button type="button" className="btn btn-sm btn-bare" onClick={onEdit}>Edit</button>
            <button type="button" className="btn btn-sm btn-bare" disabled={probe === 'loading'} onClick={onTest}>{probe === 'loading' && <Spinner />}Test</button>
            <button type="button" className="btn btn-sm btn-bare" aria-label={`Remove ${acc.name}`} onClick={onDelete}>Remove</button>
          </div>
        )}
      </div>

      <div className="units">
        {fleet ? (
          <>
            {shown.map((s) => {
              const used = s.traffic.includedBytes > 0 ? s.traffic.outBytes / s.traffic.includedBytes : 0
              return (
                <button key={s.id} type="button" className="unit" onClick={() => onServer(s.id)}>
                  <i className={s.status === 'running' ? 'on' : s.status === 'off' ? undefined : 'move'} />
                  <span className="unit-name"><b>{s.name}</b><span>{s.ipv4 || s.ipv6 || 'No public IP'}</span></span>
                  <span className="unit-type"><Flag country={s.location.country} size={16} />{s.type.name.toUpperCase()}</span>
                  <span className="unit-cpu">
                    {s.status !== 'running' ? s.status : s.cpu && <>
                      <span className="unit-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, s.cpu.now)}%` }} /></span>
                      {Math.round(s.cpu.now)}%<span className="sr"> CPU</span>
                    </>}
                  </span>
                  <span className={used >= 0.8 ? 'unit-traffic warn' : 'unit-traffic'}>
                    {s.traffic.includedBytes > 0 && <>{tb(s.traffic.outBytes)}<span> of {tb(s.traffic.includedBytes)} TB</span></>}
                  </span>
                  <span className="unit-price">{!s.priceUnknown && s.price > 0 && money(s.price)}</span>
                </button>
              )
            })}
            {servers.length > shown.length && <button type="button" className="unit unit-more" onClick={onOpen}>Show all {servers.length} servers</button>}
            {!servers.length && <p>Open the project to create its first server.</p>}
          </>
        ) : live.error ? (
          <p className="red" role="alert">{live.error.message}</p>
        ) : (
          [0, 1].map((i) => <span key={i} className="unit"><span className="skel" /></span>)
        )}
      </div>
    </article>
  )
}
