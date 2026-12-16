import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { API, notifyAccountChanged, session } from '../api'
import { useAccounts } from '../accounts'
import { useIsDesktop } from '../hooks'
import { Ic } from '../icons'
import { TopBar } from '../components/topbar'
import { Overlay } from '../components/sheets'
import { Spinner, Tag } from '../components/ui'
import { useToast } from '../components/toast'
import { age } from '../format'
import type { AccountInfo, AccountProbe } from '../types'

const pad2 = (n: number) => String(n).padStart(2, '0')

export default function Accounts() {
  const navigate = useNavigate()
  const desktop = useIsDesktop()
  const toast = useToast()
  const { accounts, activeId, loading, select, reload } = useAccounts()

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<AccountInfo | null>(null)
  const [deleting, setDeleting] = useState<AccountInfo | null>(null)
  const [probes, setProbes] = useState<Record<string, AccountProbe | 'loading'>>({})

  const signOut = () => {
    session.clear()
    navigate('/signin', { replace: true })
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
        title: 'Failed to remove account',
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
          alignItems: 'flex-end',
          justifyContent: 'space-between',
          padding: desktop ? '26px 40px 0' : '14px 16px 0',
          gap: 16,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: desktop ? 18 : 12 }}>
          <h1 className="d" style={{ margin: 0, fontSize: desktop ? 92 : 44 }}>
            Accounts
          </h1>
          <span className="d" style={{ fontSize: desktop ? 38 : 44, color: 'var(--accent)', marginTop: desktop ? 4 : 0 }}>
            {pad2(accounts.length)}
          </span>
        </div>

        <button
          type="button"
          className="btn btn-red"
          style={{ height: 44, padding: desktop ? '0 22px' : '0 16px' }}
          onClick={openAdd}
        >
          <Ic.Plus />
          Add account
        </button>
      </section>

      <section style={{ padding: `24px ${px}px 48px` }}>
        {loading && accounts.length === 0 ? (
          <div className="card" style={{ padding: 24, display: 'flex', alignItems: 'center', gap: 12 }}>
            <Spinner />
            <span className="m t3" style={{ fontSize: 12 }}>Loading accounts…</span>
          </div>
        ) : accounts.length === 0 ? (
          <div className="card" style={{ padding: desktop ? 32 : 20, maxWidth: 560 }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <span className="sq sq-warn" />
              <span className="m" style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--warn)' }}>
                NO ACCOUNTS CONFIGURED
              </span>
            </div>
            <p style={{ fontSize: 20, fontWeight: 600, margin: '14px 0 0', lineHeight: 1.25 }}>
              Add your first Hetzner Cloud API token.
            </p>
            <p className="t2" style={{ fontSize: 13.5, lineHeight: 1.55, margin: '8px 0 0' }}>
              Tokens are managed right here in the panel — no need to put <span className="m">HCLOUD_TOKEN</span> in{' '}
              <span className="m">.env</span>. You can add multiple Hetzner projects and switch between them anytime.
            </p>
            <button
              type="button"
              className="btn btn-red"
              style={{ marginTop: 20, height: 48, padding: '0 20px' }}
              onClick={openAdd}
            >
              <Ic.Plus />
              Add Hetzner account
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {accounts.map((acc) => {
              const isActive = acc.id === activeId
              const probe = probes[acc.id]
              return (
                <div
                  key={acc.id}
                  className="card"
                  style={{
                    padding: desktop ? '18px 20px' : '14px 14px',
                    borderColor: isActive ? 'var(--line3)' : 'var(--line)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: desktop ? 'center' : 'flex-start',
                      justifyContent: 'space-between',
                      flexDirection: desktop ? 'row' : 'column',
                      gap: 14,
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <span className={isActive ? 'sq sq-run' : 'sq sq-off'} />
                        <span style={{ fontSize: 17, fontWeight: 600, letterSpacing: '-0.01em' }}>{acc.name}</span>
                        {isActive && <Tag cls="tag tag-run">Active</Tag>}
                        {acc.hasProxy && <Tag cls="tag">Proxy</Tag>}
                      </div>

                      <div
                        className="m t3"
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          gap: '6px 18px',
                          fontSize: 11.5,
                          marginTop: 8,
                          marginLeft: 20,
                        }}
                      >
                        <span>TOKEN {acc.tokenHint}</span>
                        <span>PROXY {acc.hasProxy ? acc.proxy : 'DEFAULT'}</span>
                        <span>ADDED {age(acc.createdAt).toUpperCase()} AGO</span>
                      </div>

                      {probe && probe !== 'loading' && (
                        <div
                          className="m"
                          style={{
                            fontSize: 11,
                            marginTop: 10,
                            marginLeft: 20,
                            color: probe.ok ? 'var(--run)' : 'var(--accent-soft)',
                          }}
                        >
                          {probe.ok
                            ? `OK · HTTP ${probe.status} · ${probe.latencyMs} MS${probe.exitIp ? ` · EXIT ${probe.exitIp}` : ''}`
                            : `FAIL · ${probe.error || `HTTP ${probe.status}`}`}
                        </div>
                      )}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      {!isActive && (
                        <button
                          type="button"
                          className="btn btn-sm btn-red"
                          onClick={() => {
                            select(acc.id)
                            toast.push({ kind: 'success', title: `Switched to ${acc.name}` })
                          }}
                        >
                          Use account
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={probe === 'loading'}
                        onClick={() => void runTest(acc)}
                      >
                        {probe === 'loading' ? <Spinner /> : <Ic.Refresh />}
                        Test
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => openEdit(acc)}
                      >
                        <Ic.Edit />
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-dng"
                        aria-label={`Remove ${acc.name}`}
                        onClick={() => setDeleting(acc)}
                      >
                        <Ic.Trash />
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        <p className="m t3" style={{ fontSize: 10.5, margin: '18px 0 0', lineHeight: 1.7 }}>
          CREATE A READ + WRITE API TOKEN IN HETZNER CLOUD CONSOLE → SECURITY → API TOKENS. TOKENS ARE STORED LOCALLY ON
          THE PANEL SERVER AND NEVER RETURNED IN FULL TO THE BROWSER.
        </p>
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

      <Overlay open={!!deleting} onClose={() => setDeleting(null)} kind="dialog" label="Remove account" width={460}>
        <div style={{ padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="eb" style={{ color: 'var(--accent-soft)' }}>Remove account</span>
            <button type="button" className="btn btn-ico btn-bare" aria-label="Close" onClick={() => setDeleting(null)}>
              <Ic.X />
            </button>
          </div>
          <p style={{ fontSize: 18, fontWeight: 600, margin: '14px 0 0', lineHeight: 1.3 }}>
            Remove “{deleting?.name}” from Hector?
          </p>
          <p className="t2" style={{ fontSize: 13.5, lineHeight: 1.5, margin: '8px 0 0' }}>
            This only removes the saved API token from this panel. Your servers and Floating IPs in Hetzner are not affected.
          </p>
          <div style={{ display: 'flex', gap: 10, marginTop: 22, justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => setDeleting(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn-red" onClick={() => void confirmDelete()}>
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
      setError('Account name is required.')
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
    <Overlay open={open} onClose={onClose} kind="dialog" label={editing ? 'Edit account' : 'Add Hetzner account'} width={520}>
      <form onSubmit={(e) => void submit(e)} style={{ padding: 22 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="eb">{editing ? 'Edit Hetzner account' : 'Add Hetzner account'}</span>
          <button type="button" className="btn btn-ico btn-bare" aria-label="Close" onClick={onClose}>
            <Ic.X />
          </button>
        </div>

        <div style={{ marginTop: 18 }}>
          <label className="lbl" htmlFor="acc-name">Account label</label>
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
            <label className="m t2" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 11, marginTop: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={clearProxy}
                onChange={(e) => setClearProxy(e.target.checked)}
              />
              CLEAR CUSTOM PROXY (FALL BACK TO GLOBAL PROXY_URL)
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
              fontSize: 11.5,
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
          <button type="submit" className="btn btn-red" disabled={busy}>
            {busy && <Spinner />}
            {editing ? 'Save changes' : 'Verify & add'}
          </button>
        </div>
      </form>
    </Overlay>
  )
}
