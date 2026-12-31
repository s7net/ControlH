import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { API, notifyAccountChanged, session } from '../api'
import { useAccounts } from '../accounts'
import { useIsDesktop } from '../hooks'
import { Ic } from '../icons'
import { TopBar } from '../components/topbar'
import { Overlay } from '../components/sheets'
import { Spinner } from '../components/ui'
import { useToast } from '../components/toast'
import { age } from '../format'
import type { AccountInfo, AccountProbe } from '../types'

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
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: desktop ? 18 : 12 }}>
          <h1 className="d" style={{ margin: 0 }}>
            Projects
          </h1>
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
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 300px), 1fr))', gap: 16 }}>
            {accounts.map((acc) => {
              const isActive = acc.id === activeId
              const probe = probes[acc.id]
              return (
                <div
                  key={acc.id}
                  className="card"
                  style={{ display: 'flex', flexDirection: 'column', borderColor: isActive ? 'var(--ctrl)' : 'var(--line)' }}
                >
                  <button
                    type="button"
                    aria-label={`Open project ${acc.name}`}
                    onClick={() => openProject(acc)}
                    style={{ flex: 1, padding: '20px 20px 18px', textAlign: 'left', minWidth: 0 }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span className={isActive ? 'sq sq-run' : 'sq sq-off'} />
                      <span style={{ fontSize: 19, fontWeight: 600, minWidth: 0, overflowWrap: 'anywhere' }}>{acc.name}</span>
                    </span>
                    <span className="m t3" style={{ display: 'grid', gap: 6, fontSize: 12, marginTop: 14 }}>
                      <span>{acc.tokenHint}</span>
                      {acc.hasProxy && <span style={{ overflowWrap: 'anywhere' }}>Proxy {acc.proxy}</span>}
                      <span>Added {age(acc.createdAt)} ago</span>
                      {probe && probe !== 'loading' && (
                        <span style={{ color: probe.ok ? 'var(--run)' : 'var(--accent-soft)', overflowWrap: 'anywhere' }}>
                          {probe.ok
                            ? `OK · HTTP ${probe.status} · ${probe.latencyMs} ms${probe.exitIp ? ` · exit ${probe.exitIp}` : ''}`
                            : `Failed · ${probe.error || `HTTP ${probe.status}`}`}
                        </span>
                      )}
                    </span>
                  </button>

                  {me?.owner && <div style={{ display: 'flex', gap: 8, padding: '10px 12px', borderTop: '1px solid var(--line)' }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={probe === 'loading'}
                      onClick={() => void runTest(acc)}
                    >
                      {probe === 'loading' ? <Spinner /> : <Ic.Refresh />}
                      Test
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => openEdit(acc)}>
                      <Ic.Edit />
                      Edit
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-dng"
                      style={{ marginLeft: 'auto' }}
                      aria-label={`Remove ${acc.name}`}
                      onClick={() => setDeleting(acc)}
                    >
                      <Ic.Trash />
                    </button>
                  </div>}
                </div>
              )
            })}
          </div>
        )}

        {me?.owner && <p className="t3" style={{ fontSize: 13, margin: '18px 0 0', lineHeight: 1.7 }}>
          Create a token in the Hetzner console under Security → API tokens, with read and write access. Tokens stay on
          this server and are never sent back in full to the browser.
        </p>}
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
  const [proxy, setProxy] = useState('')
  const [clearProxy, setClearProxy] = useState(false)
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
    setProxy('')
    setClearProxy(false)
    setShowToken(false)
    setError('')
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    const trimmedName = name.trim()
    const trimmedToken = token.trim()
    const trimmedProxy = proxy.trim()

    if (!trimmedName) {
      setError('Project name is required.')
      return
    }
    if (!editing && !trimmedToken) {
      setError('Hetzner Cloud API token is required.')
      return
    }

    setBusy(true)
    setError('')
    try {
      if (editing) {
        const req: { name?: string; token?: string; proxy?: string } = { name: trimmedName }
        if (trimmedToken) req.token = trimmedToken
        if (clearProxy) req.proxy = ''
        else if (trimmedProxy) req.proxy = trimmedProxy
        const saved = await API.accountUpdate(editing.id, req)
        await onSaved(saved, false)
      } else {
        const saved = await API.accountAdd({
          name: trimmedName,
          token: trimmedToken,
          proxy: trimmedProxy || undefined,
        })
        await onSaved(saved, true)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not verify token with Hetzner.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Overlay open={open} onClose={onClose} kind="dialog" label={editing ? 'Edit project' : 'New project'} width={520}>
      <form onSubmit={(e) => void submit(e)} style={{ padding: 22 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="eb">{editing ? 'Edit project' : 'New project'}</span>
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

        <div style={{ marginTop: 16 }}>
          <label className="lbl" htmlFor="acc-proxy">
            Proxy URL override (optional)
          </label>
          <div className="field">
            <input
              id="acc-proxy"
              value={proxy}
              disabled={clearProxy}
              placeholder={editing?.hasProxy ? editing.proxy : 'socks5://user:pass@host:port (uses global PROXY_URL if empty)'}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => setProxy(e.target.value)}
            />
          </div>
          {editing?.hasProxy && (
            <label className="m t2" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, marginTop: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={clearProxy}
                onChange={(e) => setClearProxy(e.target.checked)}
              />
              Remove this proxy and use the global PROXY_URL
            </label>
          )}
        </div>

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
